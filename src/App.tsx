import React, { useState, useEffect } from "react";
import {
  Download,
  Link2,
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  History,
  Video,
  Play,
  Trash2,
  Smartphone,
  Sparkles,
  Heart,
  MessageCircle,
  Share2,
  X,
  RefreshCw,
  Music
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface Author {
  name: string;
  avatar: string;
}

interface Statistics {
  likes: number;
  comments: number;
  shares: number;
}

interface DouyinVideoData {
  title: string;
  cover: string;
  nwmVideoUrl: string;
  wmVideoUrl: string;
  author: Author;
  statistics: Statistics;
  images?: string[];
  timestamp?: number;
  originalUrl?: string;
}

export default function App() {
  const [inputUrl, setInputUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoData, setVideoData] = useState<DouyinVideoData | null>(null);
  const [history, setHistory] = useState<DouyinVideoData[]>([]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [copiedMain, setCopiedMain] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [selectedImages, setSelectedImages] = useState<number[]>([]);
  const [dlProgress, setDlProgress] = useState<{
    active: boolean;
    title: string;
    type: 'video' | 'audio' | 'image';
    progress: number;
    loadedBytes: number;
  }>({
    active: false,
    title: "",
    type: 'video',
    progress: 0,
    loadedBytes: 0
  });

  // Reset selected images when new data is parsed
  useEffect(() => {
    setSelectedImages([]);
  }, [videoData]);

  // Reset selected images when new video/slideshow data is loaded
  useEffect(() => {
    setSelectedImages([]);
  }, [videoData]);

  // Load download history from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem("douyin_download_history");
      if (saved) {
        setHistory(JSON.parse(saved));
      }
    } catch (e) {
      console.error("Failed to load history:", e);
    }
  }, []);

  // Save download history to localStorage
  const saveToHistory = (data: DouyinVideoData, originalUrl: string) => {
    try {
      const itemToSave: DouyinVideoData = {
        ...data,
        originalUrl,
        timestamp: Date.now()
      };

      // Remove duplicate if exists (by original URL or title)
      const filtered = history.filter(
        item => item.originalUrl !== originalUrl && item.title !== data.title
      );

      const newHistory = [itemToSave, ...filtered].slice(0, 10); // Keep last 10 entries
      setHistory(newHistory);
      localStorage.setItem("douyin_download_history", JSON.stringify(newHistory));
    } catch (e) {
      console.error("Failed to save history:", e);
    }
  };

  // Remove individual history item
  const removeFromHistory = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    try {
      const newHistory = history.filter((_, i) => i !== index);
      setHistory(newHistory);
      localStorage.setItem("douyin_download_history", JSON.stringify(newHistory));
    } catch (err) {
      console.error(err);
    }
  };

  // Clear all history
  const clearHistory = () => {
    setHistory([]);
    localStorage.removeItem("douyin_download_history");
  };

  // Handle parse request
  const handleParse = async (urlToParse: string = inputUrl) => {
    if (!urlToParse.trim()) {
      setError("Vui lòng nhập liên kết hoặc dán nội dung chia sẻ từ Douyin.");
      return;
    }

    setLoading(true);
    setError(null);
    setVideoData(null);

    try {
      const response = await fetch("/api/parse", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: urlToParse }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        setVideoData(result.data);
        saveToHistory(result.data, urlToParse);
      } else {
        setError(result.error || "Có lỗi xảy ra khi phân tích liên kết. Vui lòng kiểm tra lại liên kết.");
      }
    } catch (err: any) {
      console.error("Error parsing link:", err);
      setError("Không thể kết nối đến máy chủ. Vui lòng thử lại sau.");
    } finally {
      setLoading(false);
    }
  };

  // Quick action to paste from clipboard
  const handlePasteClipboard = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          setInputUrl(text);
          // Auto parse if it looks like a valid URL or sharing content
          if (text.includes("douyin.com")) {
            handleParse(text);
          }
        }
      } else {
        alert("Trình duyệt không hỗ trợ đọc bộ nhớ tạm tự động. Bạn vui lòng tự dán (Paste) thủ công.");
      }
    } catch (err) {
      console.warn("Clipboard access denied/failed:", err);
    }
  };

  // Clean title for filenames or shares
  const getCleanTitle = (title: string) => {
    return title.replace(/[#@]/g, "").trim().substring(0, 40) || "douyin_video";
  };

  // Helper to copy text to clipboard
  const copyToClipboard = async (text: string, isMain: boolean = false, index: number | null = null) => {
    try {
      await navigator.clipboard.writeText(text);
      if (isMain) {
        setCopiedMain(true);
        setTimeout(() => setCopiedMain(false), 2000);
      } else if (index !== null) {
        setCopiedIndex(index);
        setTimeout(() => setCopiedIndex(null), 2000);
      }
    } catch (err) {
      console.error("Copy failed:", err);
    }
  };

  // Helper to format large numbers
  const formatNumber = (num: number): string => {
    if (!num) return "0";
    if (num >= 1000000) {
      return (num / 1000000).toFixed(1) + "M";
    }
    if (num >= 1000) {
      return (num / 1000).toFixed(1) + "k";
    }
    return num.toLocaleString();
  };

  // Helper for direct trigger download via proxy
  const getProxyDownloadUrl = (videoUrl: string, title: string, type: 'video' | 'audio' | 'image' = 'video') => {
    return `/api/download?url=${encodeURIComponent(videoUrl)}&title=${encodeURIComponent(getCleanTitle(title))}&type=${type}`;
  };

  // Helper to trigger download with progress tracking
  const triggerDownload = async (mediaUrl: string, title: string, type: 'video' | 'audio' | 'image') => {
    const cleanTitle = getCleanTitle(title);
    const proxyUrl = getProxyDownloadUrl(mediaUrl, title, type);
    
    setDlProgress({
      active: true,
      title: cleanTitle,
      type,
      progress: 0,
      loadedBytes: 0
    });
    
    try {
      const response = await fetch(proxyUrl);
      if (!response.ok) {
        throw new Error(`Tải xuống thất bại với mã lỗi: ${response.status}`);
      }
      
      const contentLengthHeader = response.headers.get('Content-Length');
      const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
      
      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("Không thể khởi tạo luồng dữ liệu.");
      }
      
      const chunks: Uint8Array[] = [];
      let loadedBytes = 0;
      
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        
        chunks.push(value);
        loadedBytes += value.length;
        
        const percent = totalBytes > 0 ? Math.round((loadedBytes / totalBytes) * 100) : -1;
        
        setDlProgress(prev => ({
          ...prev,
          progress: percent,
          loadedBytes
        }));
      }
      
      const blob = new Blob(chunks, {
        type: type === 'audio' ? 'audio/mpeg' : type === 'image' ? response.headers.get('Content-Type') || 'image/jpeg' : 'video/mp4'
      });
      
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      const ext = type === 'audio' ? 'mp3' : type === 'image' ? 'jpg' : 'mp4';
      a.download = `${cleanTitle}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      
      URL.revokeObjectURL(blobUrl);
    } catch (err: any) {
      console.error("Lỗi khi tải file:", err);
      alert(`Không thể tải file: ${err.message || err}`);
    } finally {
      setDlProgress(prev => ({ ...prev, active: false }));
    }
  };

  // Helper to toggle image selection
  const toggleSelectImage = (idx: number) => {
    setSelectedImages((prev) => {
      if (prev.includes(idx)) {
        return prev.filter((i) => i !== idx);
      } else {
        return [...prev, idx];
      }
    });
  };

  // Helper to select/deselect all images
  const toggleSelectAll = () => {
    if (!videoData || !videoData.images) return;
    if (selectedImages.length === videoData.images.length) {
      setSelectedImages([]);
    } else {
      setSelectedImages(videoData.images.map((_, idx) => idx));
    }
  };

  // Helper to download only the selected images sequentially with progress tracking
  const downloadSelectedImages = async () => {
    if (!videoData || !videoData.images || videoData.images.length === 0) return;
    
    const targets = selectedImages.length > 0 
      ? selectedImages 
      : videoData.images.map((_, idx) => idx);

    for (let order = 0; order < targets.length; order++) {
      const idx = targets[order];
      const imgUrl = videoData.images![idx];
      await triggerDownload(imgUrl, `${videoData.title}_${idx + 1}`, 'image');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      {/* Dynamic Background Design Elements */}
      <div className="absolute inset-0 bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_50%_50%_at_50%_50%,#000_70%,transparent_100%)] pointer-events-none" />

      {/* Main Container */}
      <main className="flex-1 w-full max-w-lg mx-auto px-4 py-8 md:py-12 relative z-10">

        {/* Header Title Section */}
        <header className="text-center mb-8">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 100, delay: 0.1 }}
            className="inline-flex items-center justify-center p-3 bg-rose-500 text-white rounded-2xl shadow-md shadow-rose-100 mb-4"
            id="app_logo"
          >
            <Video className="w-8 h-8" />
          </motion.div>

          <motion.h1
            initial={{ y: -10, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="text-3xl font-bold font-display tracking-tight text-slate-900"
            id="app_title"
          >
            Tải Video <span className="text-rose-500">Douyin & TikTok</span>
          </motion.h1>

          <motion.p
            initial={{ y: -5, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.3 }}
            className="text-sm text-slate-500 mt-2 max-w-sm mx-auto"
            id="app_subtitle"
          >
            Tải video không logo (watermark), chất lượng gốc từ Douyin và TikTok, dễ dàng lưu về cả điện thoại và máy tính.
          </motion.p>
        </header>

        {/* Input Card */}
        <motion.section
          initial={{ y: 15, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.4 }}
          className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100"
          id="input_section"
        >
          <div className="space-y-4">
            <label htmlFor="url-input" className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Dán liên kết video Douyin hoặc TikTok
            </label>

            <div className="relative">
              <div className="absolute left-4 top-3.5 text-slate-400">
                <Link2 className="w-5 h-5" />
              </div>

              <textarea
                id="url-input"
                rows={3}
                className="w-full pl-11 pr-4 py-3 bg-slate-50 hover:bg-slate-50/80 focus:bg-white rounded-2xl border border-slate-100 focus:border-rose-300 focus:ring-4 focus:ring-rose-500/10 outline-none text-slate-700 placeholder-slate-400 text-sm transition-all resize-none"
                placeholder="Dán liên kết (Ví dụ: https://v.douyin.com/... hoặc https://www.tiktok.com/...) hoặc toàn bộ đoạn văn bản chia sẻ từ ứng dụng"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
              />

              {inputUrl && (
                <button
                  onClick={() => setInputUrl("")}
                  className="absolute right-3 top-3 p-1 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-200 transition-colors"
                  aria-label="Xóa văn bản"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Quick Actions (Paste from Clipboard) */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handlePasteClipboard}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium rounded-xl transition-all"
                id="btn_paste_clipboard"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Tự động dán từ clipboard
              </button>

              <div className="flex gap-2">
                {inputUrl && (
                  <button
                    onClick={() => handleParse()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-rose-600 text-xs font-medium rounded-xl transition-all"
                  >
                    Xóa & Tải lại
                  </button>
                )}
              </div>
            </div>

            {/* Action Submit Button */}
            <button
              onClick={() => handleParse()}
              disabled={loading || !inputUrl.trim()}
              className={`w-full py-4 px-6 font-semibold text-sm rounded-2xl shadow-lg transition-all flex items-center justify-center gap-2 ${loading
                  ? "bg-slate-100 text-slate-400 cursor-not-allowed shadow-none"
                  : !inputUrl.trim()
                    ? "bg-rose-100 text-rose-400 cursor-not-allowed shadow-none"
                    : "bg-rose-500 hover:bg-rose-600 text-white shadow-rose-200 hover:shadow-rose-300 transform active:scale-[0.98]"
                }`}
              id="btn_submit_parse"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  Đang phân tích liên kết...
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5" />
                  Phân tích video không logo
                </>
              )}
            </button>
          </div>
        </motion.section>

        {/* Error Alert Box */}
        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ height: 0, opacity: 0, marginTop: 0 }}
              animate={{ height: "auto", opacity: 1, marginTop: 16 }}
              exit={{ height: 0, opacity: 0, marginTop: 0 }}
              className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 overflow-hidden"
              id="alert_error"
            >
              <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-amber-900">Không thể phân tích link</p>
                <p className="text-xs text-amber-700 leading-relaxed">{error}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results Section */}
        <AnimatePresence>
          {videoData && (
            <motion.section
              initial={{ scale: 0.95, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 15 }}
              transition={{ type: "spring", damping: 25, stiffness: 120 }}
              className="mt-6 bg-white rounded-3xl p-6 shadow-md border border-slate-100 overflow-hidden space-y-5"
              id="results_section"
            >
              {/* Creator Card */}
              <div className="flex items-center gap-3">
                <img
                  src={videoData.author.avatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=100&h=100&q=80"}
                  alt={videoData.author.name}
                  className="w-11 h-11 rounded-full object-cover border border-slate-100"
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-slate-800 truncate">@{videoData.author.name}</h3>
                  <p className="text-xs text-slate-400">Tác giả trên Douyin</p>
                </div>
              </div>

              {/* Title Description */}
              <p className="text-sm text-slate-700 leading-relaxed font-normal whitespace-pre-line bg-slate-50 p-3.5 rounded-2xl border border-slate-50 max-h-24 overflow-y-auto">
                {videoData.title}
              </p>

              {/* Slideshow Photo Grid / Preview or Cover Preview */}
              {videoData.images && videoData.images.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Danh sách hình ảnh ({videoData.images.length} ảnh)
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={toggleSelectAll}
                        className="text-[10px] font-bold uppercase tracking-wider text-rose-500 hover:text-rose-600 bg-rose-50 px-2.5 py-1.5 rounded-lg transition-colors border border-rose-100/50"
                      >
                        {selectedImages.length === videoData.images.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                      </button>
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1 select-none">
                    {videoData.images.map((imgUrl, idx) => {
                      const isSelected = selectedImages.includes(idx);
                      return (
                        <div 
                          key={idx} 
                          onClick={() => toggleSelectImage(idx)}
                          className={`relative aspect-[3/4] rounded-xl overflow-hidden bg-slate-100 group border cursor-pointer transition-all duration-200 ${
                            isSelected 
                              ? "ring-4 ring-rose-500 ring-offset-1 scale-[0.98] border-transparent shadow-md" 
                              : "border-slate-100 hover:border-slate-300 shadow-sm"
                          }`}
                        >
                          <img 
                            src={imgUrl} 
                            alt={`Slide ${idx + 1}`} 
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                          
                          {/* Selection Checkbox Overlay */}
                          <div className={`absolute top-2 right-2 w-5.5 h-5.5 rounded-full flex items-center justify-center border transition-all z-20 ${
                            isSelected 
                              ? "bg-rose-500 border-white text-white shadow-md scale-110" 
                              : "bg-black/35 border-white/60 text-white/80 group-hover:bg-black/50"
                          }`}>
                            {isSelected ? (
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            ) : (
                              <span className="w-1.5 h-1.5 rounded-full bg-white/40" />
                            )}
                          </div>

                          {/* Action Hover Controls */}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-2 opacity-0 group-hover:opacity-100 transition-opacity flex justify-end gap-1.5 z-10">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                triggerDownload(imgUrl, `${videoData.title}_${idx + 1}`, 'image');
                              }}
                              className="p-1.5 bg-white text-rose-500 rounded-lg hover:bg-rose-50 shadow transition-colors"
                              title="Tải ảnh này về"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                copyToClipboard(imgUrl, false);
                              }}
                              className="p-1.5 bg-white text-slate-600 rounded-lg hover:bg-slate-50 shadow transition-colors"
                              title="Sao chép link ảnh"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          
                          <span className="absolute bottom-2 left-2 text-[10px] font-bold text-white bg-black/50 px-1.5 py-0.5 rounded z-10">
                            {idx + 1}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Cover & Live Preview Button (Video Mode) */
                <div className="relative aspect-video rounded-2xl overflow-hidden bg-slate-900 group shadow-sm border border-slate-100">
                  <img
                    src={videoData.cover}
                    alt="Video Cover"
                    className="w-full h-full object-cover opacity-85 group-hover:scale-105 transition-transform duration-500"
                    referrerPolicy="no-referrer"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

                  {/* Live Preview Overlay Button */}
                  <button
                    onClick={() => setIsPreviewOpen(true)}
                    className="absolute inset-0 flex items-center justify-center group/play transition-all"
                    aria-label="Xem trước video"
                  >
                    <span className="p-4 bg-white/95 hover:bg-white text-rose-500 rounded-full shadow-lg transform group-hover/play:scale-110 transition-all flex items-center justify-center">
                      <Play className="w-6 h-6 fill-rose-500" />
                    </span>
                    <span className="absolute bottom-3 left-3.5 text-xs text-white font-medium bg-black/40 backdrop-blur-md px-2.5 py-1 rounded-lg">
                      Chạm để xem thử video
                    </span>
                  </button>
                </div>
              )}

              {/* Statistics Row */}
              <div className="grid grid-cols-3 py-1 bg-slate-50/60 rounded-xl text-center">
                <div className="py-2 flex flex-col items-center justify-center">
                  <Heart className="w-4 h-4 text-rose-500/80 mb-0.5 fill-rose-500/10" />
                  <span className="text-xs font-bold text-slate-700">{formatNumber(videoData.statistics.likes)}</span>
                  <span className="text-[10px] text-slate-400">Thích</span>
                </div>
                <div className="py-2 border-x border-slate-100 flex flex-col items-center justify-center">
                  <MessageCircle className="w-4 h-4 text-indigo-500/80 mb-0.5" />
                  <span className="text-xs font-bold text-slate-700">{formatNumber(videoData.statistics.comments)}</span>
                  <span className="text-[10px] text-slate-400">Bình luận</span>
                </div>
                <div className="py-2 flex flex-col items-center justify-center">
                  <Share2 className="w-4 h-4 text-emerald-500/80 mb-0.5" />
                  <span className="text-xs font-bold text-slate-700">{formatNumber(videoData.statistics.shares)}</span>
                  <span className="text-[10px] text-slate-400">Chia sẻ</span>
                </div>
              </div>

              {/* Action Buttons for download */}
              <div className="space-y-2.5 pt-1">
                {videoData.images && videoData.images.length > 0 ? (
                  /* DOWNLOAD SELECTED IMAGES (PRIMARY CTA) */
                  <button
                    onClick={downloadSelectedImages}
                    className="w-full py-4 px-5 bg-rose-500 hover:bg-rose-600 text-white font-semibold text-sm rounded-2xl transition-all flex items-center justify-center gap-2 shadow-md shadow-rose-100 hover:shadow-lg active:scale-[0.99]"
                    id="btn_download_selected_images"
                  >
                    <Download className="w-5 h-5" />
                    {selectedImages.length > 0 
                      ? `Tải ${selectedImages.length} ảnh đã chọn` 
                      : `Tải tất cả ${videoData.images.length} ảnh`
                    }
                  </button>
                ) : (
                  /* HIGH QUALITY NO WATERMARK (PRIMARY CTA) */
                  <button
                    onClick={() => triggerDownload(videoData.nwmVideoUrl, videoData.title, 'video')}
                    className="w-full py-4 px-5 bg-rose-500 hover:bg-rose-600 text-white font-semibold text-sm rounded-2xl transition-all flex items-center justify-center gap-2 shadow-md shadow-rose-100 hover:shadow-lg active:scale-[0.99]"
                    id="btn_download_no_watermark"
                  >
                    <Download className="w-5 h-5" />
                    Tải video không có Watermark (HD)
                  </button>
                )}

                {/* DOWNLOAD AUDIO MP3 */}
                {videoData.nwmVideoUrl && (
                  <button
                    onClick={() => triggerDownload(videoData.nwmVideoUrl, videoData.title, 'audio')}
                    className="w-full py-3.5 px-5 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold text-sm rounded-2xl transition-all flex items-center justify-center gap-2 shadow-md shadow-emerald-100 hover:shadow-lg active:scale-[0.99]"
                    id="btn_download_mp3"
                  >
                    <Music className="w-5 h-5" />
                    Tải nhạc nền MP3
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  {/* COPY DOWNLOAD LINK */}
                  <button
                    onClick={() => copyToClipboard(videoData.nwmVideoUrl, true)}
                    className="py-3 px-4 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium text-xs rounded-xl transition-colors border border-slate-100 flex items-center justify-center gap-1.5"
                    id="btn_copy_link"
                  >
                    {copiedMain ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-500" />
                        Đã sao chép link!
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        Sao chép link tải
                      </>
                    )}
                  </button>

                  {/* WATERMARKED VIDEO */}
                  {videoData.wmVideoUrl && (
                    <a
                      href={getProxyDownloadUrl(videoData.wmVideoUrl, videoData.title + " (Watermark)")}
                      className="py-3 px-4 bg-slate-50 hover:bg-slate-100 text-slate-500 font-medium text-xs rounded-xl transition-colors border border-slate-100 flex items-center justify-center gap-1.5"
                      download
                    >
                      <Download className="w-4 h-4" />
                      Tải có logo gốc
                    </a>
                  )}
                </div>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Embedded Video Player Modal (for live preview) */}
        <AnimatePresence>
          {isPreviewOpen && videoData && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
              onClick={() => setIsPreviewOpen(false)}
            >
              <motion.div
                initial={{ scale: 0.95 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.95 }}
                className="bg-slate-900 rounded-3xl w-full max-w-sm max-h-[80vh] overflow-hidden flex flex-col relative"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Modal Header */}
                <div className="absolute top-4 right-4 z-10">
                  <button
                    onClick={() => setIsPreviewOpen(false)}
                    className="p-2 bg-black/60 text-white hover:bg-black/80 rounded-full transition-colors backdrop-blur-md"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Native Video Player */}
                <div className="flex-1 overflow-hidden bg-black flex items-center justify-center min-h-[50vh]">
                  <video
                    src={videoData.nwmVideoUrl}
                    className="max-h-[70vh] w-full"
                    controls
                    autoPlay
                    playsInline
                    referrerPolicy="no-referrer"
                  />
                </div>

                {/* Modal Title Footer */}
                <div className="p-4 bg-slate-950 text-white">
                  <p className="text-xs font-bold text-rose-500 mb-1">@{videoData.author.name}</p>
                  <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed">{videoData.title}</p>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Local Download History */}
        {history.length > 0 && (
          <motion.section
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="mt-8 pt-6 border-t border-slate-200"
            id="history_section"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 text-slate-700">
                <History className="w-4 h-4 text-slate-400" />
                <h2 className="text-sm font-bold">Lịch sử tải gần đây</h2>
              </div>
              <button
                onClick={clearHistory}
                className="text-[11px] font-medium text-slate-400 hover:text-rose-500 flex items-center gap-1 transition-colors"
                id="btn_clear_history"
              >
                <Trash2 className="w-3 h-3" />
                Xóa tất cả
              </button>
            </div>

            <div className="space-y-3">
              {history.map((item, idx) => (
                <motion.div
                  key={idx}
                  whileHover={{ y: -1 }}
                  onClick={() => {
                    setVideoData(item);
                    setInputUrl(item.originalUrl || "");
                    // Scroll back to result area
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="bg-white hover:bg-slate-50 cursor-pointer p-3 rounded-2xl border border-slate-100 flex gap-3 transition-all relative group"
                >
                  {/* Thumbnail Cover */}
                  <div className="w-12 h-16 rounded-lg overflow-hidden bg-slate-100 shrink-0 relative">
                    <img
                      src={item.cover}
                      alt="cover"
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute inset-0 bg-black/10 flex items-center justify-center">
                      <Play className="w-3 h-3 text-white fill-white" />
                    </div>
                  </div>

                  {/* Info */}
                  <div className="min-w-0 flex-1 flex flex-col justify-between py-0.5">
                    <p className="text-xs font-bold text-slate-700 truncate">@{item.author.name}</p>
                    <p className="text-[11px] text-slate-500 line-clamp-2 leading-relaxed">{item.title}</p>
                    <p className="text-[10px] text-slate-400 font-mono">
                      {item.timestamp ? new Date(item.timestamp).toLocaleDateString("vi-VN", { hour: '2-digit', minute: '2-digit' }) : "Lịch sử"}
                    </p>
                  </div>

                  {/* Action Group overlay or side button */}
                  <div className="flex flex-col justify-between items-end gap-1 shrink-0 pl-1">
                    {/* Delete entry */}
                    <button
                      onClick={(e) => removeFromHistory(e, idx)}
                      className="p-1 text-slate-300 hover:text-rose-500 rounded-md hover:bg-slate-100 transition-colors"
                      title="Xóa khỏi lịch sử"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>

                    {/* Copy Link */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        copyToClipboard(item.nwmVideoUrl, false, idx);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-600 rounded-md hover:bg-slate-100 transition-colors flex items-center"
                      title="Copy link"
                    >
                      {copiedIndex === idx ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.section>
        )}

        {/* Step Guide Section */}
        <footer className="mt-12 text-center text-slate-400 text-xs border-t border-slate-150 pt-6 space-y-4">
          <div className="bg-slate-100/50 rounded-2xl p-4 text-left border border-slate-100 space-y-2">
            <h4 className="font-bold text-slate-600 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-rose-500" />
              Cách lấy link video trên điện thoại:
            </h4>
            <ol className="list-decimal pl-4 space-y-1 text-[11px] text-slate-500">
              <li>Mở ứng dụng <strong>Douyin (抖音)</strong> hoặc <strong>TikTok</strong> và chọn video cần tải.</li>
              <li>Chạm vào nút <strong>Chia sẻ (Share)</strong> ở góc phải màn hình.</li>
              <li>Chọn biểu tượng <strong>Sao chép liên kết (Copy Link)</strong>.</li>
              <li>Mở ứng dụng này lên, bấm dán liên kết và chọn tải về.</li>
            </ol>
          </div>

          <p>© {new Date().getFullYear()} Tải Video Douyin & TikTok - Bảo mật, an toàn, hoàn toàn miễn phí.</p>
        </footer>

        {/* Download Progress Overlay */}
        <AnimatePresence>
          {dlProgress.active && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4"
              id="download_progress_backdrop"
            >
              <motion.div
                initial={{ scale: 0.95, y: 10 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.95, y: 10 }}
                className="bg-white rounded-3xl p-6 shadow-xl border border-slate-100 max-w-sm w-full space-y-4 text-center animate-in fade-in-50 zoom-in-95 duration-200"
              >
                <div className="relative inline-flex items-center justify-center p-3.5 bg-rose-50 text-rose-500 rounded-2xl">
                  {dlProgress.type === 'audio' ? (
                    <Music className="w-7 h-7 animate-pulse" />
                  ) : dlProgress.type === 'image' ? (
                    <Download className="w-7 h-7 animate-bounce" />
                  ) : (
                    <Video className="w-7 h-7 animate-pulse" />
                  )}
                </div>

                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-slate-800 truncate">
                    {dlProgress.type === 'audio' 
                      ? "Đang chuyển đổi & tải nhạc..." 
                      : dlProgress.type === 'image' 
                        ? "Đang tải hình ảnh..." 
                        : "Đang tải video..."
                    }
                  </h4>
                  <p className="text-xs text-slate-400 truncate max-w-full px-4">
                    {dlProgress.title}
                  </p>
                </div>

                {/* Progress Bar */}
                <div className="space-y-2">
                  <div className="relative w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                    {dlProgress.progress >= 0 ? (
                      <motion.div
                        className="absolute left-0 top-0 bottom-0 bg-rose-500 rounded-full"
                        initial={{ width: "0%" }}
                        animate={{ width: `${dlProgress.progress}%` }}
                        transition={{ duration: 0.1 }}
                      />
                    ) : (
                      <div className="absolute left-0 top-0 bottom-0 bg-rose-500 rounded-full w-1/3 animate-shimmer" style={{
                        backgroundImage: "linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)"
                      }} />
                    )}
                  </div>
                  
                  <div className="flex justify-between items-center text-[10px] font-semibold text-slate-500">
                    <span>{(dlProgress.loadedBytes / (1024 * 1024)).toFixed(2)} MB</span>
                    <span>
                      {dlProgress.progress >= 0 ? `${dlProgress.progress}%` : "Đang xử lý..."}
                    </span>
                  </div>
                </div>

                <p className="text-[10px] text-slate-400 italic">
                  Vui lòng không đóng trình duyệt lúc này.
                </p>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

      </main>
    </div>
  );
}
