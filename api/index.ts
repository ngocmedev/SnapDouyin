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

// Robust Douyin Video Parser
async function parseDouyinVideo(inputUrl: string) {
  const url = extractUrl(inputUrl);
  if (!url) {
    throw new Error("Không tìm thấy liên kết hợp lệ trong nội dung đã nhập.");
  }

  // Attempt Strategy 1: Public open-source API (Johnserf-Seed/Tikhub-based public parser)
  try {
    const dwtfUrl = `https://api.douyin.wtf/api?url=${encodeURIComponent(url)}&minimal=true`;
    const res = await fetch(dwtfUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
      }
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.status === 'success') {
        const videoData = data.video_data || data;
        const nwmVideoUrl = videoData.nwm_video_url_HQ || videoData.nwm_video_url || videoData.video || videoData.url;
        const wmVideoUrl = videoData.wm_video_url || videoData.video_wm || videoData.wm_video;
        const title = videoData.desc || videoData.title || "Douyin Video";
        const cover = videoData.cover || videoData.dynamic_cover || videoData.cover_url;
        const authorName = videoData.author?.nickname || videoData.author?.name || "Douyin Creator";
        const authorAvatar = videoData.author?.avatar || videoData.author?.avatar_thumb || videoData.author?.avatar_url;
        const likes = videoData.statistics?.digg_count || videoData.statistics?.likes || 0;
        const comments = videoData.statistics?.comment_count || videoData.statistics?.comments || 0;
        const shares = videoData.statistics?.share_count || videoData.statistics?.shares || 0;

        let images: string[] = [];
        if (videoData.images && Array.isArray(videoData.images)) {
          images = videoData.images.map((img: any) => typeof img === 'string' ? img : img.url_list?.[0] || img.url || "").filter(Boolean);
        }

        if (nwmVideoUrl || images.length > 0) {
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
        }
      }
    }
  } catch (err) {
    console.warn("Strategy 1 (Public API) failed, trying Strategy 2...", err);
  }

  // Attempt Strategy 2: Direct Scraper (HTML Parser via window._ROUTER_DATA)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
      },
      redirect: 'follow',
    });

    if (!res.ok) {
      throw new Error(`Đầu kết nối Douyin trả về lỗi trạng thái: ${res.status}`);
    }

    const htmlText = await res.text();
    const match = htmlText.match(/window\._ROUTER_DATA\s*=\s*([\s\S]*?);?\s*<\/script>/);
    if (!match) {
      throw new Error("Không tìm thấy dữ liệu video trong phản hồi từ Douyin.");
    }

    let rawJson = match[1].trim();
    if (rawJson.endsWith(";")) {
      rawJson = rawJson.slice(0, -1);
    }

    const data = JSON.parse(rawJson);
    const videoKey = Object.keys(data.loaderData || {}).find(k => k.includes("(id)/page"));
    if (!videoKey) {
      throw new Error("Không tìm thấy dữ liệu video trang đích.");
    }

    const videoData = data.loaderData[videoKey];
    if (!videoData || !videoData.videoInfoRes || !videoData.videoInfoRes.item_list || videoData.videoInfoRes.item_list.length === 0) {
      throw new Error("Dữ liệu thông tin video trống.");
    }

    const item = videoData.videoInfoRes.item_list[0];
    const title = item.desc || "Video Douyin";
    const cover = item.video?.cover?.url_list?.[0] || "";
    const wmVideoUrl = item.video?.play_addr?.url_list?.[0] || "";
    const nwmVideoUrl = wmVideoUrl ? wmVideoUrl.replace('/playwm/', '/play/') : "";

    // Extract images if it is a slideshow
    let images: string[] = [];
    if (item.images && Array.isArray(item.images)) {
      images = item.images.map((img: any) => img.url_list?.[0] || "").filter(Boolean);
    }

    const authorName = item.author?.nickname || "Douyin Creator";
    const authorAvatar = item.author?.avatar_thumb?.url_list?.[0] || "";

    const likes = item.statistics?.digg_count || 0;
    const comments = item.statistics?.comment_count || 0;
    const shares = item.statistics?.share_count || 0;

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
    throw new Error(err.message || "Không thể tải thông tin video.");
  }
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

// API Route: Direct Video/Audio Proxy Download
app.get("/api/download", async (req, res) => {
  const { url, title, type } = req.query;
  if (!url || typeof url !== 'string') {
    return res.status(400).send("Đường dẫn không hợp lệ.");
  }

  try {
    const mediaRes = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
        'Referer': 'https://www.douyin.com/'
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
      if (process.env.VERCEL || !ffmpeg) {
        return res.status(400).send("Tính năng tải nhạc MP3 không khả dụng trên môi trường Vercel Serverless. Vui lòng tải video về hoặc chạy dự án ở local để tải nhạc.");
      }

      // Set headers for MP3 download
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(cleanTitle)}.mp3"`);
      res.setHeader('Content-Type', 'audio/mpeg');

      if (mediaRes.body) {
        // Convert the Web ReadableStream to a Node.js Readable stream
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
      } else {
        res.status(500).send("Luồng tải âm thanh trống.");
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
