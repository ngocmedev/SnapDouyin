import express from "express";
import path from "path";
import { Readable } from "stream";

let ffmpeg: any = null;

async function initFFmpeg() {
  if (!process.env.VERCEL) {
    try {
      const { default: ff } = await import("fluent-ffmpeg");
      const { default: ffPath } = await import("ffmpeg-static");
      ffmpeg = ff;
      if (ffPath) {
        ffmpeg.setFfmpegPath(ffPath);
      }
    } catch (err) {
      console.warn("FFmpeg not loaded dynamically:", err);
    }
  }
}
initFFmpeg();

// Helper to extract clean URL from text
function extractUrl(text: string): string | null {
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  const match = text.match(urlRegex);
  return match ? match[0] : null;
}

// Extract Douyin item ID from short URL or long URL
async function extractDouyinItemId(inputUrl: string): Promise<{ itemId: string | null; resolvedUrl: string }> {
  const url = extractUrl(inputUrl);
  if (!url) {
    return { itemId: null, resolvedUrl: "" };
  }

  let targetUrl = url;

  // Resolve short URL (v.douyin.com) by following redirect
  if (targetUrl.includes("v.douyin.com") || targetUrl.includes("douyin.com/t/")) {
    try {
      const res = await fetch(targetUrl, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        redirect: "manual",
      });
      const location = res.headers.get("location");
      if (location) {
        targetUrl = location;
      }
    } catch (e: any) {
      console.warn("Failed to resolve Douyin short url:", e.message);
    }
  }

  // Extract numeric ID from patterns: /video/123, /note/123, modal_id=123, aweme_id=123, or 18-21 digit sequences
  const idMatch =
    targetUrl.match(/\/(?:video|note|slides)\/(\d+)/) ||
    targetUrl.match(/[?&](?:modal_id|aweme_id|item_id)=(\d+)/) ||
    targetUrl.match(/(\d{18,21})/);

  const itemId = idMatch ? idMatch[1] : null;
  return { itemId, resolvedUrl: targetUrl };
}

const toHttps = (u: string) => (u && u.startsWith("http://") ? u.replace("http://", "https://") : u || "");

// Normalize a raw aweme object (from slidesinfo / reflow APIs) into our response shape
function normalizeAweme(item: any) {
  const images: string[] = Array.isArray(item.images)
    ? item.images
        .map((img: any) => {
          const list: string[] = img.url_list || [];
          // Prefer jpeg variant (better compatibility), fallback to first url (webp)
          return list.find((u) => u.includes(".jpeg") || u.includes(".jpg")) || list[0] || "";
        })
        .filter(Boolean)
    : [];

  let nwmVideoUrl = "";
  let wmVideoUrl = "";
  if (images.length === 0) {
    const uri: string = item.video?.play_addr?.uri || "";
    wmVideoUrl = toHttps(item.video?.play_addr?.url_list?.[0] || "");
    nwmVideoUrl =
      uri && !uri.startsWith("http")
        ? `https://aweme.snssdk.com/aweme/v1/play/?video_id=${uri}&ratio=1080p&line=0`
        : wmVideoUrl.replace("/playwm/", "/play/");
  }

  return {
    title: item.desc || "Video Douyin",
    cover:
      item.video?.origin_cover?.url_list?.[0] ||
      item.video?.cover?.url_list?.[0] ||
      images[0] ||
      "",
    nwmVideoUrl,
    wmVideoUrl,
    musicUrl: item.music?.play_url?.url_list?.[0] || "",
    author: {
      name: item.author?.nickname || "Douyin Creator",
      avatar: item.author?.avatar_thumb?.url_list?.[0] || item.author?.avatar_medium?.url_list?.[0] || "",
    },
    statistics: {
      likes: item.statistics?.digg_count || 0,
      comments: item.statistics?.comment_count || 0,
      shares: item.statistics?.share_count || 0,
    },
    images,
  };
}

// Robust Douyin Video Parser
async function parseDouyinVideo(inputUrl: string) {
  const { itemId, resolvedUrl } = await extractDouyinItemId(inputUrl);

  if (itemId) {
    // Strategy 0: iesdouyin slidesinfo API (works for both image/slide posts and regular videos)
    try {
      const ep = `https://www.iesdouyin.com/web/api/v2/aweme/slidesinfo/?reflow_source=reflow_page&web_id=7000000000000000000&device_id=7000000000000000000&aweme_ids=%5B${itemId}%5D&request_source=200`;
      const res = await fetch(ep, {
        headers: {
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
          "Referer": "https://www.iesdouyin.com/",
        },
      });
      if (res.ok) {
        const data = await res.json();
        const item = (data?.aweme_details || []).find((it: any) => String(it.aweme_id) === String(itemId));
        if (item) {
          const result = normalizeAweme(item);
          if (result.nwmVideoUrl || result.images.length > 0) {
            return result;
          }
        }
      }
    } catch (err: any) {
      console.warn("slidesinfo API failed:", err.message);
    }

    // Strategy 1: Multi-endpoint Official Feed API (fastest, cleanest 1080p stream without watermark)
    const endpoints = [
      `https://api5-core-c-lf.amemv.com/aweme/v1/feed/?aweme_id=${itemId}`,
      `https://api.amemv.com/aweme/v1/feed/?aweme_id=${itemId}`,
      `https://aweme.snssdk.com/aweme/v1/feed/?aweme_id=${itemId}`,
      `https://aweme-hl.snssdk.com/aweme/v1/feed/?aweme_id=${itemId}`,
    ];

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
            "Accept": "application/json",
          },
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (data && data.aweme_list && data.aweme_list.length > 0) {
          // IMPORTANT: feed endpoint may ignore aweme_id and return recommended (random) videos.
          // Only accept the item that exactly matches the requested id.
          const rawItem = data.aweme_list.find((it: any) => String(it.aweme_id) === String(itemId));
          if (rawItem) {
            const title = rawItem.desc || "Video Douyin";
            const cover =
              rawItem.video?.cover?.url_list?.[0] ||
              rawItem.video?.origin_cover?.url_list?.[0] ||
              rawItem.video?.dynamic_cover?.url_list?.[0] ||
              "";

            let nwmVideoUrl = rawItem.video?.play_addr?.url_list?.[0] || "";
            if (nwmVideoUrl && nwmVideoUrl.startsWith("http://")) {
              nwmVideoUrl = nwmVideoUrl.replace("http://", "https://");
            }

            let wmVideoUrl = rawItem.video?.download_addr?.url_list?.[0] || nwmVideoUrl;
            if (wmVideoUrl && wmVideoUrl.startsWith("http://")) {
              wmVideoUrl = wmVideoUrl.replace("http://", "https://");
            }

            const musicUrl = rawItem.music?.play_url?.url_list?.[0] || "";

            let images: string[] = [];
            if (rawItem.images && Array.isArray(rawItem.images)) {
              images = rawItem.images.map((img: any) => img.url_list?.[0] || "").filter(Boolean);
            } else if (rawItem.image_post_info?.images && Array.isArray(rawItem.image_post_info.images)) {
              images = rawItem.image_post_info.images
                .map((img: any) => img.display_image?.url_list?.[0] || img.url_list?.[0] || "")
                .filter(Boolean);
            }

            const authorName = rawItem.author?.nickname || "Douyin Creator";
            const authorAvatar =
              rawItem.author?.avatar_thumb?.url_list?.[0] ||
              rawItem.author?.avatar_medium?.url_list?.[0] ||
              "";

            const likes = rawItem.statistics?.digg_count || 0;
            const comments = rawItem.statistics?.comment_count || 0;
            const shares = rawItem.statistics?.share_count || 0;

            if (nwmVideoUrl || images.length > 0) {
              return {
                title,
                cover,
                nwmVideoUrl: nwmVideoUrl || "",
                wmVideoUrl: wmVideoUrl || "",
                musicUrl: musicUrl || "",
                author: {
                  name: authorName,
                  avatar: authorAvatar,
                },
                statistics: {
                  likes,
                  comments,
                  shares,
                },
                images,
              };
            }
          }
        }
      } catch (err: any) {
        console.warn(`Feed endpoint ${ep} failed:`, err.message);
      }
    }
  }

  // Strategy 2: Direct Scraper (HTML Parser via window._ROUTER_DATA)
  try {
    // Prefer the iesdouyin share page (contains window._ROUTER_DATA) when we know the item id
    const rawUrl = itemId
      ? `https://www.iesdouyin.com/share/video/${itemId}/`
      : resolvedUrl || extractUrl(inputUrl);
    if (!rawUrl) {
      throw new Error("Không tìm thấy liên kết hợp lệ trong nội dung đã nhập.");
    }

    const res = await fetch(rawUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
      },
      redirect: "follow",
    });

    if (!res.ok) {
      throw new Error(`Đầu kết nối Douyin trả về mã lỗi: ${res.status}`);
    }

    const htmlText = await res.text();
    const match = htmlText.match(/window\._ROUTER_DATA\s*=\s*([\s\S]*?);?\s*<\/script>/);
    if (match) {
      let rawJson = match[1].trim();
      if (rawJson.endsWith(";")) {
        rawJson = rawJson.slice(0, -1);
      }

      const data = JSON.parse(rawJson);
      const videoKey = Object.keys(data.loaderData || {}).find(k => k.includes("(id)/page") || k.includes("video"));
      const itemList = videoKey ? data.loaderData[videoKey]?.videoInfoRes?.item_list || [] : [];
      const item = itemId
        ? itemList.find((it: any) => String(it.aweme_id) === String(itemId))
        : itemList[0];
      if (item) {
        const title = item.desc || "Video Douyin";
        const cover = item.video?.cover?.url_list?.[0] || "";
        let wmVideoUrl = item.video?.play_addr?.url_list?.[0] || "";
        if (wmVideoUrl.startsWith("http://")) {
          wmVideoUrl = wmVideoUrl.replace("http://", "https://");
        }
        const videoUri = item.video?.play_addr?.uri || "";
        const nwmVideoUrl = videoUri && !videoUri.startsWith("http")
          ? `https://aweme.snssdk.com/aweme/v1/play/?video_id=${videoUri}&ratio=1080p&line=0`
          : wmVideoUrl.replace("/playwm/", "/play/");
        const musicUrl = item.music?.play_url?.url_list?.[0] || "";

        let images: string[] = [];
        if (item.images && Array.isArray(item.images)) {
          images = item.images.map((img: any) => img.url_list?.[0] || "").filter(Boolean);
        }

        const authorName = item.author?.nickname || "Douyin Creator";
        const authorAvatar = item.author?.avatar_thumb?.url_list?.[0] || "";

        const likes = item.statistics?.digg_count || 0;
        const comments = item.statistics?.comment_count || 0;
        const shares = item.statistics?.share_count || 0;

        return {
          title,
          cover,
          nwmVideoUrl: nwmVideoUrl || "",
          wmVideoUrl: wmVideoUrl || "",
          musicUrl: musicUrl || "",
          author: {
            name: authorName,
            avatar: authorAvatar,
          },
          statistics: {
            likes,
            comments,
            shares,
          },
          images,
        };
      }
    }
  } catch (err: any) {
    console.warn("Direct HTML parser failed:", err.message);
  }

  throw new Error("Không thể phân tích hoặc lấy dữ liệu video từ Douyin. Vui lòng kiểm tra lại liên kết.");
}

// Robust TikTok Video Parser
async function parseTikTokVideo(inputUrl: string) {
  const url = extractUrl(inputUrl);
  if (!url) {
    throw new Error("Không tìm thấy liên kết hợp lệ trong nội dung đã nhập.");
  }

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
      redirect: 'follow'
    });

    if (!res.ok) {
      throw new Error(`Đầu kết nối TikTok trả về lỗi trạng thái: ${res.status}`);
    }

    const htmlText = await res.text();
    const match = htmlText.match(/<script id="api-data" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) {
      throw new Error("Không tìm thấy dữ liệu video trong phản hồi từ TikTok.");
    }

    const data = JSON.parse(match[1]);
    const videoDetail = data.videoDetail;
    if (!videoDetail || !videoDetail.itemInfo || !videoDetail.itemInfo.itemStruct) {
      throw new Error("Không tìm thấy thông tin chi tiết video trên TikTok.");
    }

    const item = videoDetail.itemInfo.itemStruct;
    const title = item.desc || "Video TikTok";
    const cover = item.video?.cover || item.video?.originCover || "";
    const nwmVideoUrl = item.video?.playAddr || "";
    const wmVideoUrl = item.video?.downloadAddr || "";

    // Extract images if it is a slideshow
    let images: string[] = [];
    if (item.imagePost && item.imagePost.images && Array.isArray(item.imagePost.images)) {
      images = item.imagePost.images.map((img: any) => {
        return img.displayImage?.urlList?.[0] || img.imageURL?.urlList?.[0] || img.imageURL?.url_list?.[0] || "";
      }).filter(Boolean);
    }

    const authorName = item.author?.nickname || item.author?.uniqueId || "TikTok Creator";
    const authorAvatar = item.author?.avatarThumb || "";

    const likes = item.stats?.diggCount || 0;
    const comments = item.stats?.commentCount || 0;
    const shares = item.stats?.shareCount || 0;

    if (!nwmVideoUrl && images.length === 0) {
      throw new Error("Không tìm thấy liên kết video hoặc hình ảnh hợp lệ.");
    }

    return {
      title,
      cover,
      nwmVideoUrl: nwmVideoUrl || "",
      wmVideoUrl: wmVideoUrl || "",
      author: {
        name: authorName,
        avatar: authorAvatar
      },
      statistics: {
        likes,
        comments,
        shares
      },
      images
    };
  } catch (err: any) {
    throw new Error(err.message || "Không thể tải thông tin video TikTok.");
  }
}

const app = express();
app.use(express.json());

// API Route: Parse Douyin / TikTok shared text or link
app.post("/api/parse", async (req, res) => {
  const { url } = req.body;
  if (!url) {
    return res.status(400).json({ success: false, error: "Vui lòng cung cấp liên kết video." });
  }

  try {
    let data;
    if (url.includes("tiktok.com")) {
      data = await parseTikTokVideo(url);
    } else {
      data = await parseDouyinVideo(url);
    }
    res.json({ success: true, data });
  } catch (err: any) {
    console.error("Lỗi khi phân tích liên kết:", err.message);
    res.status(500).json({ success: false, error: err.message || "Không thể tải thông tin video." });
  }
});

// API Route: Video/Audio Streaming Proxy (supports HTTP 206 Partial Content & Range requests for HTML5 <video>)
app.options("/api/stream", (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range');
  res.sendStatus(204);
});

app.get("/api/stream", async (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== 'string') {
    return res.status(400).send("Đường dẫn không hợp lệ.");
  }

  try {
    const isTikTok = url.includes("tiktok.com") || url.includes("musical.ly") || url.includes("tiktokv.com");
    const referer = isTikTok ? "https://www.tiktok.com/" : "https://www.douyin.com/";

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      'Referer': referer,
      'Accept': '*/*',
    };

    if (req.headers.range) {
      headers['Range'] = req.headers.range;
    }

    const upstreamRes = await fetch(url, {
      method: "GET",
      headers,
    });

    if (!upstreamRes.ok && upstreamRes.status !== 206) {
      return res.status(upstreamRes.status).send(`Không thể tải video từ máy chủ gốc: ${upstreamRes.statusText}`);
    }

    res.status(upstreamRes.status);

    const contentType = upstreamRes.headers.get('content-type') || 'video/mp4';
    const contentLength = upstreamRes.headers.get('content-length');
    const contentRange = upstreamRes.headers.get('content-range');
    const acceptRanges = upstreamRes.headers.get('accept-ranges') || 'bytes';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }

    if (req.method === 'HEAD') {
      return res.end();
    }

    if (!upstreamRes.body) {
      return res.status(500).send("Luồng video trống.");
    }

    const nodeStream = Readable.fromWeb(upstreamRes.body as any);
    nodeStream.on('error', (err: any) => {
      if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        console.warn("Stream pipe error:", err.message);
      }
    });

    req.on('close', () => {
      nodeStream.destroy();
    });

    nodeStream.pipe(res);
  } catch (err: any) {
    console.error("Lỗi khi stream video proxy:", err);
    if (!res.headersSent) {
      res.status(500).send(`Lỗi phát video: ${err.message}`);
    }
  }
});

// API Route: Direct Video/Audio Proxy Download
app.get("/api/download", async (req, res) => {
  const { url, title, type } = req.query;
  if (!url || typeof url !== 'string') {
    return res.status(400).send("Đường dẫn không hợp lệ.");
  }

  try {
    const isTikTok = url.includes("tiktok.com") || url.includes("musical.ly") || url.includes("tiktokv.com");
    const referer = isTikTok ? "https://www.tiktok.com/" : "https://www.douyin.com/";

    const mediaRes = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Referer': referer
      }
    });

    if (!mediaRes.ok) {
      return res.status(mediaRes.status).send(`Không thể kết nối đến máy chủ lưu trữ: ${mediaRes.statusText}`);
    }

    // Forward the Content-Length header to the client for tracking download progress
    const contentLength = mediaRes.headers.get('content-length');
    if (contentLength && type !== 'audio') {
      res.setHeader('Content-Length', contentLength);
    }

    // Clean title to use as clean filename
    let cleanTitle = (typeof title === 'string' ? title : 'douyin_media')
      .replace(/[\/\\?%*:|"<>\s]/g, '_')
      .substring(0, 100);

    if (!cleanTitle) {
      cleanTitle = 'douyin_media';
    }

    if (type === 'audio') {
      const contentType = mediaRes.headers.get('content-type') || '';
      const isDirectAudio = contentType.includes('audio') || url.includes('.mp3');

      // Set headers for MP3 download
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(cleanTitle)}.mp3"`);
      res.setHeader('Content-Type', 'audio/mpeg');

      if (!mediaRes.body) {
        return res.status(500).send("Luồng tải âm thanh trống.");
      }

      if (isDirectAudio) {
        // Direct audio streaming without needing FFmpeg
        const nodeStream = Readable.fromWeb(mediaRes.body as any);
        nodeStream.pipe(res);
      } else {
        if (process.env.VERCEL || !ffmpeg) {
          return res.status(400).send("Tính năng trích xuất MP3 từ video không khả dụng trên môi trường Vercel Serverless. Vui lòng tải video về hoặc chạy dự án ở local để tải nhạc.");
        }

        // Convert the Web ReadableStream to a Node.js Readable stream using FFmpeg
        const nodeStream = Readable.fromWeb(mediaRes.body as any);
        ffmpeg(nodeStream)
          .toFormat('mp3')
          .on('error', (err: any) => {
            console.error("FFmpeg conversion error:", err);
            if (!res.headersSent) {
              res.status(500).send("Lỗi khi chuyển đổi định dạng âm thanh.");
            }
          })
          .pipe(res, { end: true });
      }
    } else if (type === 'image') {
      const contentType = mediaRes.headers.get('content-type') || 'image/jpeg';
      // Set headers for Image download
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(cleanTitle)}.jpg"`);
      res.setHeader('Content-Type', contentType);

      if (mediaRes.body) {
        const nodeStream = Readable.fromWeb(mediaRes.body as any);
        nodeStream.pipe(res);
      } else {
        res.status(500).send("Luồng tải ảnh trống.");
      }
    } else {
      // Set headers to force file attachment download in browser for MP4
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(cleanTitle)}.mp4"`);
      res.setHeader('Content-Type', 'video/mp4');

      if (mediaRes.body) {
        const nodeStream = Readable.fromWeb(mediaRes.body as any);
        nodeStream.pipe(res);
      } else {
        res.status(500).send("Luồng tải video trống.");
      }
    }
  } catch (err: any) {
    console.error("Lỗi khi tải phương tiện proxy:", err);
    res.status(500).send(`Có lỗi xảy ra: ${err.message}`);
  }
});

// Bootstrap for local development
async function bootstrap() {
  if (!process.env.VERCEL) {
    const PORT = 3000;
    if (process.env.NODE_ENV !== "production") {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  }
}

bootstrap().catch((err) => {
  console.error("Failed to bootstrap server:", err);
});

export default app;
