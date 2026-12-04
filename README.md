# SnapDouyin — Công cụ Tải Video, Ảnh & Nhạc Douyin / TikTok Không Watermark

Ứng dụng web giúp phân tích và tải nhanh **video không logo (watermark)**, **bộ ảnh (slideshow / Note)**, **ảnh bìa HD** và **nhạc nền MP3** từ **Douyin (抖音)** và **TikTok**, hỗ trợ tốt cả trên điện thoại lẫn máy tính.

---

## Các công cụ & tính năng có trong web

1. **Phân tích liên kết tự động (Douyin & TikTok)**
   - Hỗ trợ link rút gọn (`v.douyin.com/...`), link đầy đủ (`/video/...`, `/note/...`, `tiktok.com/...`) hoặc **toàn bộ đoạn văn bản chia sẻ** sao chép trực tiếp từ ứng dụng (hệ thống tự động tách liên kết).
   - Nút **Tự động dán từ clipboard** giúp dán và tự động phân tích ngay khi phát hiện link Douyin.

2. **Xem thử Video không logo & Ảnh bìa HD**
   - **Tab Demo Video**: Phát xem trước trực tiếp bản video HD không watermark qua streaming proxy (hỗ trợ tua mượt với HTTP 206 Range).
   - **Chế độ rạp chiếu (Phóng to)**: Mở trình phát toàn màn hình để xem chi tiết trước khi tải.
   - **Tab Ảnh bìa HD**: Xem và tải ảnh bìa gốc độ phân giải cao của video.

3. **Tải Video chất lượng cao**
   - **Tải video không có Watermark (HD)**: Lưu trực tiếp file `.mp4` chất lượng gốc kèm thanh hiển thị tiến trình (`%` và dung lượng `MB`).
   - **Tải có logo gốc**: Tùy chọn dự phòng nếu muốn giữ watermark gốc.
   - **Sao chép link tải**: Copy nhanh URL tải trực tiếp vào bộ nhớ tạm.

4. **Công cụ tải bộ ảnh / Bài đăng Note (`图文`)**
   - Tự động nhận diện bài đăng ảnh đơn hoặc nhiều ảnh (slideshow).
   - Hỗ trợ **chọn từng ảnh**, **Chọn tất cả / Bỏ chọn tất cả**, **tải lẻ từng ảnh**, **tải hàng loạt ảnh đã chọn** hoặc **sao chép link ảnh**.

5. **Nghe thử & Tải nhạc nền MP3**
   - Trình phát **Nghe thử nhạc nền MP3** tích hợp sẵn ngay trong khung kết quả.
   - Nút **Tải nhạc nền MP3** hoạt động trực tiếp với các bài đăng có luồng âm thanh gốc (bao gồm bài đăng ảnh ghép nhạc).
   - Hỗ trợ trích xuất MP3 từ luồng video bằng **FFmpeg** khi chạy ứng dụng ở môi trường local *(trên môi trường Vercel Serverless không hỗ trợ chuyển đổi FFmpeg, chỉ tải trực tiếp được các nguồn có sẵn luồng audio)*.

6. **Thông tin tác giả & Thống kê bài đăng**
   - Hiển thị ảnh đại diện, tên tác giả (`@nickname`), nội dung mô tả và số liệu **Lượt thích**, **Bình luận**, **Chia sẻ**.

7. **Lịch sử tải gần đây**
   - Tự động lưu tối đa **10 liên kết gần nhất** ngay trên trình duyệt (`localStorage`) và tự động dọn dẹp sau **2 ngày** để tránh link hết hạn.
   - Cho phép bấm mở lại nhanh, sao chép link, xóa từng mục hoặc xóa toàn bộ lịch sử.

---

## Cách sử dụng

### Bước 1: Lấy liên kết từ Douyin hoặc TikTok
1. Mở ứng dụng **Douyin (抖音)** hoặc **TikTok** và chọn video / bài ảnh muốn tải.
2. Nhấn nút **Chia sẻ (Share)** ở góc phải màn hình.
3. Chọn **Sao chép liên kết (Copy Link)**.

### Bước 2: Phân tích & tải xuống trên web
1. Mở trang web **SnapDouyin**.
2. Dán liên kết (hoặc toàn bộ đoạn chữ chia sẻ vừa copy) vào ô nhập liệu — hoặc bấm **Tự động dán từ clipboard**.
3. Nhấn **Tải video không logo** để hệ thống phân tích.
4. Khi kết quả hiển thị, bạn có thể:
   - Xem trước video ở tab **Demo Video**, xem ảnh bìa ở tab **Ảnh bìa HD** hoặc bấm biểu tượng phóng to.
   - Nhấn **Tải video không có Watermark (HD)** để lưu video `.mp4`.
   - Với bài đăng ảnh: chọn các ảnh cần lưu rồi nhấn **Tải ảnh đã chọn / Tải tất cả ảnh**.
   - Nghe thử hoặc nhấn **Tải nhạc nền MP3** để lưu nhạc nền.

---

## Cấu trúc API của hệ thống

| Endpoint | Phương thức | Chức năng |
| --- | --- | --- |
| `/api/parse` | `POST` | Nhận `{ "url": "..." }` và trả về thông tin chi tiết (tiêu đề, tác giả, thống kê, link video không logo, danh sách ảnh, nhạc nền). |
| `/api/stream` | `GET` | Proxy phát trực tuyến video/audio cho trình phát trên trình duyệt (hỗ trợ HTTP `206 Partial Content` & `Range`). |
| `/api/download` | `GET` | Proxy tải tệp trực tiếp (`type=video \| audio \| image`), tự động chọn mirror CDN ổn định và gửi kèm `Content-Length`. |

---

## Cài đặt & chạy dự án (Dành cho lập trình viên)

**Yêu cầu:** Node.js 20 trở lên.

1. Cài đặt các gói phụ thuộc:
   ```bash
   npm install
   ```
2. Chạy ở chế độ phát triển (Frontend Vite + Backend Express tại `http://localhost:3000`):
   ```bash
   npm run dev
   ```
3. Kiểm tra kiểu TypeScript:
   ```bash
   npm run lint
   ```
4. Build và chạy bản production:
   ```bash
   npm run build
   npm start
   ```

### Triển khai lên Vercel
Dự án đã được cấu hình sẵn tệp [`vercel.json`](./vercel.json) để định tuyến `/api/*` tới Express Serverless Function (`api/index.ts`) và phục vụ giao diện SPA từ `dist/`. Bạn chỉ cần kết nối repository với Vercel và deploy.

---

## Công nghệ sử dụng

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Motion, Lucide React.
- **Backend:** Express, Node.js Fetch API, Fluent-FFmpeg & FFmpeg Static (cho trích xuất MP3 ở môi trường local).
