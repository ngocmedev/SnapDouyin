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

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
const BAIDU_SPIDER_UA =
  "Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)";

// Helper to fetch with timeout and retry on transient network/connect timeouts
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  retries = 1,
  timeoutMs = 6500
): Promise<Response> {
  let lastErr: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err: any) {
      lastErr = err;
      if (attempt === retries) throw err;
    }
  }
  throw lastErr;
}

// Cache iesdouyin ttwid cookie in memory (required by Douyin SSR to populate window._ROUTER_DATA.videoInfoRes)
let cachedIesCookie = "";
let cachedIesCookieAt = 0;
const IES_COOKIE_TTL_MS = 30 * 60 * 1000;

function extractCookiePairs(res: Response): string {
  const anyHeaders = res.headers as any;
  const rawCookies: string[] =
    typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : [res.headers.get("set-cookie") || ""];
  return rawCookies
    .map((c) => c.split(";")[0]?.trim())
    .filter((kv) => kv && kv.includes("="))
    .join("; ");
}

async function ensureIesCookie(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedIesCookie && Date.now() - cachedIesCookieAt < IES_COOKIE_TTL_MS) {
    return cachedIesCookie;
  }
  try {
    const res = await fetchWithRetry(
      "https://www.iesdouyin.com/share/video/7000000000000000000/",
      {
        method: "HEAD",
        headers: { "User-Agent": MOBILE_UA },
        redirect: "manual",
      },
      1,
      5000
    );
    const pairs = extractCookiePairs(res);
    if (pairs.includes("ttwid=")) {
      cachedIesCookie = pairs;
      cachedIesCookieAt = Date.now();
      return cachedIesCookie;
    }
  } catch (err: any) {
    console.warn("Failed to prefetch iesdouyin ttwid cookie:", err.message);
  }
  return cachedIesCookie;
}

// Helper to extract clean URL from text
function extractUrl(text: string): string | null {
  const urlRegex = /(https?:\/\/[^\s]+)/gi;
  const match = text.match(urlRegex);
  return match ? match[0].replace(/[.,;!?)"'】》]+$/, "") : null;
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
      const res = await fetchWithRetry(
        targetUrl,
        {
          method: "GET",
          headers: {
            "User-Agent": MOBILE_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          },
          redirect: "manual",
        },
        1,
        6000
      );
      const location = res.headers.get("location");
      if (location) {
        targetUrl = location;
      }
      const pairs = extractCookiePairs(res);
      if (pairs.includes("ttwid=")) {
        cachedIesCookie = pairs;
        cachedIesCookieAt = Date.now();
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

// Provide Douyin CDN mirror fallbacks in /api/stream & /api/download when a domestic China node times out
function getMediaMirrorUrls(url: string): string[] {
  const urls = [url];
  if (!url.includes("x-signature=")) {
    if (/^https:\/\/sf\d+-cdn-tos\.douyinstatic\.com\//.test(url)) {
      urls.push(url.replace(/^https:\/\/sf\d+-cdn-tos\.douyinstatic\.com\//, "https://sf11-cdn-tos.douyinstatic.com/"));
      urls.push(url.replace(/^https:\/\/sf\d+-cdn-tos\.douyinstatic\.com\//, "https://sf3-cdn-tos.douyinstatic.com/"));
    }
    if (/^https:\/\/lf\d+-music-east\.douyinstatic\.com\//.test(url)) {
      urls.push(url.replace(/^https:\/\/lf\d+-music-east\.douyinstatic\.com\//, "https://lf26-music-east.douyinstatic.com/"));
      urls.push(url.replace(/^https:\/\/lf\d+-music-east\.douyinstatic\.com\//, "https://lf9-music-east.douyinstatic.com/"));
    }
  }
  return Array.from(new Set(urls));
}

// Connect/TTFB timeout only (cleared once headers arrive so large video/audio body streams never abort mid-download)
async function fetchStreamWithConnectTimeout(
  url: string,
  headers: Record<string, string>,
  connectTimeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), connectTimeoutMs);
  try {
    return await fetch(url, { method: "GET", headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMediaUpstream(url: string, headers: Record<string, string>): Promise<Response> {
  const candidates = getMediaMirrorUrls(url);
  let lastErr: any;
  for (const candidate of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fetchStreamWithConnectTimeout(candidate, headers, 7000);
      } catch (err: any) {
        lastErr = err;
      }
    }
  }
  throw lastErr;
}

// Pick the most globally reachable image URL from Douyin's url_list
// Avoid "-ex-" domestic provincial ISP CDN nodes (e.g. p5-ex-gddgtc-sign.douyinpic.com) which often time out outside China
function pickBestImageUrl(list: string[] | undefined): string {
  if (!Array.isArray(list) || list.length === 0) return "";
  const globalUrls = list.filter((u) => u && !u.includes("-ex-"));
  const pool = globalUrls.length > 0 ? globalUrls : list;
  const chosen =
    pool.find((u) => u.includes(".jpeg") || u.includes(".jpg")) ||
    pool.find((u) => u.includes("p26-") || u.includes("p11-") || u.includes("p3-")) ||
    pool[0] ||
    "";
  return toHttps(chosen);
}

// Normalize a raw aweme object (from _ROUTER_DATA / slidesinfo / reflow APIs) into our response shape
function normalizeAweme(item: any) {
  const rawImages = Array.isArray(item.images)
    ? item.images
    : Array.isArray(item.image_post_info?.images)
      ? item.image_post_info.images
      : [];

  const images: string[] = rawImages
    .map((img: any) => pickBestImageUrl(img.url_list || img.display_image?.url_list))
    .filter(Boolean);

  const uri: string = item.video?.play_addr?.uri || "";
  let nwmVideoUrl = "";
  let wmVideoUrl = "";
  let musicUrl = toHttps(item.music?.play_url?.url_list?.[0] || "");

  if (images.length === 0) {
    wmVideoUrl = toHttps(item.video?.play_addr?.url_list?.[0] || "");
    nwmVideoUrl =
      uri && !uri.startsWith("http")
        ? `https://aweme.snssdk.com/aweme/v1/play/?video_id=${uri}&ratio=1080p&line=0`
        : wmVideoUrl.replace("/playwm/", "/play/");
  } else if (!musicUrl && uri.startsWith("http")) {
    // For image/note posts, iesdouyin stores the direct audio stream URL inside video.play_addr.uri
    musicUrl = toHttps(uri);
  }

  return {
    title: item.desc || "Video Douyin",
    cover:
      pickBestImageUrl(item.video?.origin_cover?.url_list) ||
      pickBestImageUrl(item.video?.cover?.url_list) ||
      images[0] ||
      "",
    nwmVideoUrl,
    wmVideoUrl,
    musicUrl,
    author: {
      name: item.author?.nickname || "Douyin Creator",
      avatar: toHttps(item.author?.avatar_thumb?.url_list?.[0] || item.author?.avatar_medium?.url_list?.[0] || ""),
    },
    statistics: {
      likes: item.statistics?.digg_count || 0,
      comments: item.statistics?.comment_count || 0,
      shares: item.statistics?.share_count || 0,
    },
    images,
  };
}

// Helper to fetch and extract item from iesdouyin SSR share page (requires ttwid cookie)
async function fetchIesShareItem(shareUrl: string, itemId: string | null, cookie: string): Promise<{ item: any | null; newCookie: string }> {
  const res = await fetchWithRetry(
    shareUrl,
    {
      method: "GET",
      headers: {
        "User-Agent": MOBILE_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      redirect: "follow",
    },
    1,
    6500
  );

  const newCookie = extractCookiePairs(res);
  if (newCookie.includes("ttwid=")) {
    cachedIesCookie = newCookie;
    cachedIesCookieAt = Date.now();
  }

  if (!res.ok) {
    return { item: null, newCookie };
  }

  const htmlText = await res.text();
  const match = htmlText.match(/window\._ROUTER_DATA\s*=\s*([\s\S]*?);?\s*<\/script>/);
  if (!match) {
    return { item: null, newCookie };
  }

  let rawJson = match[1].trim();
  if (rawJson.endsWith(";")) {
    rawJson = rawJson.slice(0, -1);
  }

  const data = JSON.parse(rawJson);
  const loaderValues = Object.values(data.loaderData || {}) as any[];
  const pageData = loaderValues.find((v) => v && Array.isArray(v.videoInfoRes?.item_list));
  const itemList: any[] = pageData?.videoInfoRes?.item_list || [];
  const item = itemId
    ? itemList.find((it: any) => String(it.aweme_id) === String(itemId)) || itemList[0]
    : itemList[0];

  return { item: item || null, newCookie };
}

// Robust Douyin Video & Note Parser
async function parseDouyinVideo(inputUrl: string) {
  // Resolve short link and warm up iesdouyin ttwid cookie concurrently
  const [{ itemId, resolvedUrl }, initialCookie] = await Promise.all([
    extractDouyinItemId(inputUrl),
    ensureIesCookie(),
  ]);

  let cookie = initialCookie || cachedIesCookie;

  // Strategy 1 (Primary): iesdouyin SSR Share Page with ttwid cookie (works for both Videos and Image/Music Notes)
  try {
    const shareUrls = itemId
      ? [
          `https://www.iesdouyin.com/share/video/${itemId}/?from_ssr=1`,
          `https://www.iesdouyin.com/share/note/${itemId}/?from_ssr=1`,
        ]
      : [resolvedUrl || extractUrl(inputUrl) || ""].filter(Boolean);

    if (shareUrls.length === 0) {
      throw new Error("Không tìm thấy liên kết hợp lệ trong nội dung đã nhập.");
    }

    for (const shareUrl of shareUrls) {
      let { item, newCookie } = await fetchIesShareItem(shareUrl, itemId, cookie);

      // If cookie was missing or expired on the first try, retry once with newly issued ttwid cookie
      if (!item) {
        const refreshed = newCookie.includes("ttwid=") ? newCookie : await ensureIesCookie(true);
        if (refreshed && refreshed !== cookie) {
          cookie = refreshed;
          ({ item } = await fetchIesShareItem(shareUrl, itemId, cookie));
        }
      }

      if (item) {
        const result = normalizeAweme(item);
        if (result.nwmVideoUrl || result.images.length > 0) {
          return result;
        }
      }
    }
  } catch (err: any) {
    console.warn("SSR _ROUTER_DATA parser failed:", err.message);
  }

  if (itemId) {
    // Strategy 2: iesdouyin slidesinfo API (fallback for multi-slide / live-photo carousels)
    try {
      const ep = `https://www.iesdouyin.com/web/api/v2/aweme/slidesinfo/?reflow_source=reflow_page&web_id=7400000000000000000&device_id=7400000000000000000&aweme_ids=%5B${itemId}%5D&request_source=200`;
      const res = await fetchWithRetry(
        ep,
        {
          headers: {
            "User-Agent": MOBILE_UA,
            "Referer": "https://www.iesdouyin.com/",
            ...(cookie ? { Cookie: cookie } : {}),
          },
        },
        0,
        5000
      );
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

    // Strategy 3: Baiduspider SEO JSON-LD fallback for Douyin Note / Image posts
    try {
      const res = await fetchWithRetry(
        `https://www.douyin.com/note/${itemId}`,
        {
          headers: { "User-Agent": BAIDU_SPIDER_UA },
          redirect: "follow",
        },
        0,
        6000
      );
      if (res.ok) {
        const html = await res.text();
        const ldMatches = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
        for (const m of ldMatches) {
          try {
            const ld = JSON.parse(m[1]);
            if (ld && Array.isArray(ld.image) && ld.image.length > 0) {
              const images = ld.image.map((u: string) => toHttps(u)).filter(Boolean);
              const likesStat = (ld.interactionStatistic || []).find((s: any) =>
                String(s?.interactionType?.["@type"] || "").includes("LikeAction")
              );
              return {
                title: ld.articleBody || ld.headline || "Bài đăng Douyin",
                cover: images[0] || "",
                nwmVideoUrl: "",
                wmVideoUrl: "",
                musicUrl: "",
                author: {
                  name: ld.author?.name || "Douyin Creator",
                  avatar: toHttps(ld.author?.image || ""),
                },
                statistics: {
                  likes: Number(likesStat?.userInteractionCount || 0),
                  comments: Number(ld.commentCount || 0),
                  shares: Number(ld.repostCount || 0),
                },
                images,
              };
            }
          } catch {}
        }
      }
    } catch (err: any) {
      console.warn("Baiduspider SEO fallback failed:", err.message);
    }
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

    const upstreamRes = await fetchMediaUpstream(url, headers);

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

    const mediaRes = await fetchMediaUpstream(url, {
      'User-Agent': MOBILE_UA,
      'Referer': referer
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

    const pipeSafe = (webBody: any) => {
      const nodeStream = Readable.fromWeb(webBody);
      nodeStream.on('error', (err: any) => {
        if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE' && err.name !== 'AbortError') {
          console.warn("Download stream error:", err.message);
        }
      });
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    };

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
        if (contentLength) {
          res.setHeader('Content-Length', contentLength);
        }
        // Direct audio streaming without needing FFmpeg
        pipeSafe(mediaRes.body);
      } else {
        if (process.env.VERCEL || !ffmpeg) {
          return res.status(400).send("Tính năng trích xuất MP3 từ video không khả dụng trên môi trường Vercel Serverless. Vui lòng tải video về hoặc chạy dự án ở local để tải nhạc.");
        }

        // Convert the Web ReadableStream to a Node.js Readable stream using FFmpeg
        const nodeStream = Readable.fromWeb(mediaRes.body as any);
        nodeStream.on('error', () => {});
        req.on('close', () => nodeStream.destroy());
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
        pipeSafe(mediaRes.body);
      } else {
        res.status(500).send("Luồng tải ảnh trống.");
      }
    } else {
      // Set headers to force file attachment download in browser for MP4
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(cleanTitle)}.mp4"`);
      res.setHeader('Content-Type', 'video/mp4');

      if (mediaRes.body) {
        pipeSafe(mediaRes.body);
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
