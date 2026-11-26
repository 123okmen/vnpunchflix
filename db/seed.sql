-- VNPunchFlix Enterprise Streaming Platform — Seed Data
-- Demo Admin: admin@vnpunchflix.dev / Admin@123456
-- Demo User : demo@vnpunchflix.dev  / Demo@123456

INSERT OR IGNORE INTO users (id, email, password_hash, role, is_locked) VALUES
(1, 'admin@vnpunchflix.dev', 'pbkdf2:100000:a1b2c3d4e5f60718293a4b5c6d7e8f90:dadff59b1ba72dbb86e148a29f69d6fb81993afe182d4960b6d694a950721e8c', 'ADMIN', 0),
(2, 'demo@vnpunchflix.dev',  'pbkdf2:100000:1029384756abcdef1029384756abcdef:dd15b2ab4a6a9b2a5420188e798f64ae6484c7d57582405db9438b39fff50712', 'USER',  0);

INSERT OR IGNORE INTO profiles (id, user_id, name, avatar, is_kids) VALUES
(1, 1, 'Admin Khanh', '👑', 0),
(2, 1, 'Bé Mây (Kids)', '🧸', 1),
(3, 2, 'Tài Khoản VIP', '🎬', 0),
(4, 2, 'Thiếu Nhi', '🦊', 1);

INSERT OR IGNORE INTO movies (id, tmdb_id, title, slug, description, poster, backdrop, trailer_url, release_year, genres, age_rating, type, views) VALUES
(1, 45269, 'Tears of Steel: Chiến Binh Thép', 'tears-of-steel-chien-binh-thep', 'Tại Amsterdam hậu tận thế, một nhóm chiến binh và nhà khoa học chạy đua với thời gian để tái hiện ký ức định mệnh nhằm cứu nhân loại khỏi binh đoàn robot nổi loạn.', 'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4', 2026, '["Khoa Học Viễn Tưởng","Hành Động","Kịch Tính"]', '16+', 'SERIES', 18420),
(2, 238, 'Sintel: Hành Trình Rồng Lửa', 'sintel-hanh-trinh-rong-lua', 'Cô gái trẻ Sintel băng qua những vùng đất băng giá và sa mạc khắc nghiệt để tìm lại chú rồng nhỏ Scales mà cô từng cứu sống, đối mặt với bí mật động trời.', 'https://images.unsplash.com/photo-1518709766631-a6a7f45921c3?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4', 2025, '["Phiêu Lưu","Hoạt Hình","Giả Tưởng"]', '13+', 'SERIES', 15290),
(3, 10378, 'Big Buck Bunny: Thỏ Khổng Lồ', 'big-buck-bunny-tho-khong-lo', 'Chú thỏ khổng lồ hiền lành quyết định dạy cho bộ ba sóc tinh nghịch một bài học nhớ đời bằng những màn bẫy hài hước giữa khu rừng xanh rực rỡ.', 'https://images.unsplash.com/photo-1585110396000-c9ffd4e4b308?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', 2025, '["Hoạt Hình","Hài Hước","Gia Đình"]', 'P', 'MOVIE', 22150),
(4, 157336, 'Biên Niên Sử Không Gian', 'bien-nien-su-khong-gian', 'Chuyến du hành vượt hố đen đến hệ sao mới của phi hành đoàn tiên phong khi Trái Đất đối diện cơn bão bụi cuối cùng.', 'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4', 2026, '["Khoa Học Viễn Tưởng","Phiêu Lưu","Tâm Lý"]', '13+', 'SERIES', 19810),
(5, 603, 'Bóng Đêm Đô Thị: Mật Mã Đỏ', 'bong-dem-do-thi-mat-ma-do', 'Một thám tử an ninh mạng lần theo dấu vết đường dây gián điệp dữ liệu xuyên quốc gia trong thành phố không ngủ, nơi mọi camera đều có thể phản chủ.', 'https://images.unsplash.com/photo-1519501025264-65ba15a82390?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4', 2026, '["Hành Động","Hình Sự","Kịch Tính"]', '18+', 'MOVIE', 16400),
(6, 129, 'Khu Rừng Ánh Sáng', 'khu-rung-anh-sang', 'Hai anh em nhỏ lạc vào khu rừng đom đóm biết nói và cùng sinh vật cổ tích giải cứu dòng suối mùa xuân trước đêm trăng tròn.', 'https://images.unsplash.com/photo-1511497584788-876760111969?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1448375240586-882707db888b?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4', 2024, '["Hoạt Hình","Gia Đình","Phiêu Lưu"]', 'P', 'MOVIE', 11340),
(7, 27205, 'Giấc Mơ Cơ Khí (Elephants Dream)', 'giac-mo-co-khi-elephants-dream', 'Proog và Emo bước vào cỗ máy siêu thực khổng lồ với hàng ngàn bánh răng sống động — ranh giới giữa thực tại và ảo giác dần tan biến.', 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4', 2025, '["Khoa Học Viễn Tưởng","Tâm Lý","Hoạt Hình"]', '13+', 'MOVIE', 9820),
(8, 550, 'Đấu Trường Tốc Độ 2026', 'dau-truong-toc-do-2026', 'Giải đua đường phố ngầm tại Tokyo và Sài Gòn quy tụ những tay lái kiệt xuất nhất châu Á trong cuộc đối đầu nghẹt thở từng phần nghìn giây.', 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4', 2026, '["Hành Động","Thể Thao","Kịch Tính"]', '16+', 'SERIES', 14750),
(9, 862, 'Vũ Trụ Đồ Chơi Nhí', 'vu-tru-do-choi-nhi', 'Khi màn đêm buông xuống, các món đồ chơi trong phòng ngủ thức giấc và mở cuộc phiêu lưu giải cứu chú gấu bông bị thất lạc.', 'https://images.unsplash.com/photo-1558060370-d644479cb6f7?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1513151233558-d860c5398176?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4', 2025, '["Hoạt Hình","Gia Đình","Hài Hước"]', 'P', 'SERIES', 13200),
(10, 496243, 'Ký Ức Sài Gòn Mưa', 'ky-uc-sai-gon-mua', 'Câu chuyện tình cảm ấm áp và sâu lắng của hai kiến trúc sư trẻ giữa những con hẻm cổ và cơn mưa chiều bất chợt của Sài Gòn.', 'https://images.unsplash.com/photo-1514565131-fce0801e5785?auto=format&fit=crop&w=480&q=80&fm=webp', 'https://images.unsplash.com/photo-1496568816309-51d7c20e3b21?auto=format&fit=crop&w=1280&q=80&fm=webp', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4', 2026, '["Tâm Lý","Lãng Mạn","Chính Kịch"]', '13+', 'MOVIE', 12650);

INSERT OR IGNORE INTO episodes (id, movie_id, season_number, episode_number, title, video_url, subtitle_url, intro_start, intro_end) VALUES
(1, 1, 1, 1, 'Tập 1: Khởi Nguồn Cỗ Máy (HLS Adaptive)', 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8', '/api/v1/subtitles/1', 5, 35),
(2, 1, 1, 2, 'Tập 2: Phòng Tuyến Amsterdam (HLS 1080p)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/2', 4, 30),
(3, 1, 1, 3, 'Tập 3: Hồi Kết Thép (HLS Adaptive)', 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8', '/api/v1/subtitles/3', 5, 32),
(4, 2, 1, 1, 'Tập 1: Lời Hứa Với Rồng Lửa (HLS)', 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8', '/api/v1/subtitles/4', 5, 35),
(5, 2, 1, 2, 'Tập 2: Đỉnh Núi Băng Giá (HLS)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/5', 5, 28),
(6, 3, 1, 1, 'Full HD: Big Buck Bunny (HLS Adaptive)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/6', 3, 25),
(7, 4, 1, 1, 'Tập 1: Cánh Cổng Hố Đen (HLS)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/7', 5, 32),
(8, 4, 1, 2, 'Tập 2: Hành Tinh Nước (HLS)', 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8', '/api/v1/subtitles/8', 5, 30),
(9, 5, 1, 1, 'Full HD: Mật Mã Đỏ (HLS)', 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8', '/api/v1/subtitles/9', 5, 30),
(10, 6, 1, 1, 'Full HD: Khu Rừng Ánh Sáng (MP4)', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', '/api/v1/subtitles/10', 4, 24),
(11, 7, 1, 1, 'Full HD: Giấc Mơ Cơ Khí (MP4)', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4', '/api/v1/subtitles/11', 5, 28),
(12, 8, 1, 1, 'Tập 1: Đêm Đua Shibuya (HLS)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/12', 4, 26),
(13, 8, 1, 2, 'Tập 2: Chung Kết Đường Phố (MP4)', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4', '/api/v1/subtitles/13', 4, 24),
(14, 9, 1, 1, 'Tập 1: Cuộc Phiêu Lưu Phòng Ngủ (HLS)', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', '/api/v1/subtitles/14', 3, 22),
(15, 9, 1, 2, 'Tập 2: Giải Cứu Gấu Bông (MP4)', 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4', '/api/v1/subtitles/15', 3, 20),
(16, 10, 1, 1, 'Full HD: Ký Ức Sài Gòn Mưa (HLS)', 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8', '/api/v1/subtitles/16', 5, 30);

INSERT OR IGNORE INTO watch_history (id, profile_id, movie_id, episode_id, progress_seconds, duration_seconds) VALUES
(1, 1, 1, 1, 145, 734),
(2, 3, 2, 4, 210, 888);

INSERT OR IGNORE INTO watchlist (id, profile_id, movie_id) VALUES
(1, 1, 1),
(2, 1, 4),
(3, 3, 2),
(4, 3, 3);

INSERT OR IGNORE INTO comments (id, profile_id, movie_id, parent_id, content, is_spoiler) VALUES
(1, 3, 1, NULL, 'Kỹ xảo phần này mượt thật sự, xem HLS 1080p trên Cloudflare không bị khựng tí nào!', 0),
(2, 1, 1, 1, 'Chuẩn luôn, bật chế độ Skip Intro qua đoạn mở đầu cực kỳ tiện!', 0),
(3, 3, 1, NULL, 'Cảnh cuối hóa ra cô kỹ sư mới là người giữ ký ức gốc giúp tắt toàn bộ đội quân robot!', 1);
