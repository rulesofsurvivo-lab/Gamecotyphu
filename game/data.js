'use strict';

// Bảng màu người chơi (khớp giao diện 3D)
const PLAYER_COLORS = ['#e53955', '#2b7fff', '#1fb86c', '#f59e0b'];

// Hệ số tiền thuê (khớp client: qo, Jo, Yo)
const RENT_MULT = [0, 2, 5, 10, 15, 22]; // level 1..5 -> Math.round(price * qo[level] / 10)
const BEACH_RENTS = [0, 50, 100, 200, 400];
const FESTIVAL_MULT = [1, 2, 2.5, 3, 3.5];

const LEVEL_NAMES = ['', 'Nhà Cấp 4', 'Nhà Lầu', 'Biệt Thự', 'Dinh Thự', 'Khách Sạn 5 Sao'];

const MAPS = ['dongbac', 'taybac', 'bactrung', 'namtrung', 'dongnam', 'mientay'];

// 32 ô bàn cờ (4 góc: 0 Xuất Phát, 8 Nhà Tù, 16 Lễ Hội, 24 Sân Bay)
// Nhóm màu: 0..7 (8 nhóm × 2-3 ô đất), 4 bãi biển (5, 13, 21, 29), cơ hội, khí vận, thuế
const BOARD_BY_MAP = {
  dongbac: [
    { kind: 'start', name: 'Xuất Phát', price: 0 },
    { kind: 'prop', group: 0, name: 'Lạng Sơn', price: 120 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'prop', group: 0, name: 'Cao Bằng', price: 140 },
    { kind: 'tax', name: 'Thuế', price: 10 },
    { kind: 'beach', name: 'Bãi Trà Cổ', price: 200 },
    { kind: 'prop', group: 1, name: 'Hà Giang', price: 160 },
    { kind: 'prop', group: 1, name: 'Bắc Kạn', price: 180 },
    { kind: 'jail', name: 'Nhà Tù', price: 0 },
    { kind: 'prop', group: 2, name: 'Thái Nguyên', price: 200 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 2, name: 'Tuyên Quang', price: 220 },
    { kind: 'prop', group: 3, name: 'Quảng Ninh', price: 240 },
    { kind: 'beach', name: 'Vịnh Hạ Long', price: 200 },
    { kind: 'prop', group: 3, name: 'Cát Bà', price: 260 },
    { kind: 'prop', group: 3, name: 'Đồ Sơn', price: 280 },
    { kind: 'fest', name: 'Lễ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Hải Phòng', price: 300 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Hải Dương', price: 320 },
    { kind: 'prop', group: 5, name: 'Bắc Giang', price: 340 },
    { kind: 'beach', name: 'Cô Tô', price: 200 },
    { kind: 'prop', group: 5, name: 'Bắc Ninh', price: 360 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'air', name: 'Sân Bay', price: 0 },
    { kind: 'prop', group: 6, name: 'Uông Bí', price: 380 },
    { kind: 'prop', group: 6, name: 'Cẩm Phả', price: 400 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 6, name: 'Móng Cái', price: 420 },
    { kind: 'beach', name: 'Bãi Cháy', price: 200 },
    { kind: 'prop', group: 7, name: 'Sầm Sơn', price: 460 },
    { kind: 'prop', group: 7, name: 'Hà Nội', price: 520 },
  ],
  mientay: [
    { kind: 'start', name: 'Xuất Phát', price: 0 },
    { kind: 'prop', group: 0, name: 'Long An', price: 120 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'prop', group: 0, name: 'Tiền Giang', price: 140 },
    { kind: 'tax', name: 'Thuế', price: 10 },
    { kind: 'beach', name: 'Hà Tiên', price: 200 },
    { kind: 'prop', group: 1, name: 'Bến Tre', price: 160 },
    { kind: 'prop', group: 1, name: 'Trà Vinh', price: 180 },
    { kind: 'jail', name: 'Nhà Tù', price: 0 },
    { kind: 'prop', group: 2, name: 'Vĩnh Long', price: 200 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 2, name: 'Đồng Tháp', price: 220 },
    { kind: 'prop', group: 3, name: 'An Giang', price: 240 },
    { kind: 'beach', name: 'Phú Quốc', price: 200 },
    { kind: 'prop', group: 3, name: 'Châu Đốc', price: 260 },
    { kind: 'prop', group: 3, name: 'Rạch Giá', price: 280 },
    { kind: 'fest', name: 'Lễ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Hậu Giang', price: 300 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Sóc Trăng', price: 320 },
    { kind: 'prop', group: 5, name: 'Bạc Liêu', price: 340 },
    { kind: 'beach', name: 'Côn Đảo', price: 200 },
    { kind: 'prop', group: 5, name: 'Sa Đéc', price: 360 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'air', name: 'Sân Bay', price: 0 },
    { kind: 'prop', group: 6, name: 'Mỹ Tho', price: 380 },
    { kind: 'prop', group: 6, name: 'Cao Lãnh', price: 400 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 6, name: 'Cà Mau', price: 420 },
    { kind: 'beach', name: 'Nam Du', price: 200 },
    { kind: 'prop', group: 7, name: 'Cần Thơ', price: 460 },
    { kind: 'prop', group: 7, name: 'TP.HCM', price: 520 },
  ],
  namtrung: [
    { kind: 'start', name: 'Xuất Phát', price: 0 },
    { kind: 'prop', group: 0, name: 'Kon Tum', price: 120 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'prop', group: 0, name: 'Pleiku', price: 140 },
    { kind: 'tax', name: 'Thuế', price: 10 },
    { kind: 'beach', name: 'Mỹ Khê', price: 200 },
    { kind: 'prop', group: 1, name: 'Buôn Ma Thuột', price: 160 },
    { kind: 'prop', group: 1, name: 'Đắk Nông', price: 180 },
    { kind: 'jail', name: 'Nhà Tù', price: 0 },
    { kind: 'prop', group: 2, name: 'Tam Kỳ', price: 200 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 2, name: 'Quảng Ngãi', price: 220 },
    { kind: 'prop', group: 3, name: 'Quy Nhơn', price: 240 },
    { kind: 'beach', name: 'Kỳ Co', price: 200 },
    { kind: 'prop', group: 3, name: 'Tuy Hòa', price: 260 },
    { kind: 'prop', group: 3, name: 'Cam Ranh', price: 280 },
    { kind: 'fest', name: 'Lễ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Nha Trang', price: 300 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 4, name: 'Phan Rang', price: 320 },
    { kind: 'prop', group: 5, name: 'Phan Thiết', price: 340 },
    { kind: 'beach', name: 'Mũi Né', price: 200 },
    { kind: 'prop', group: 5, name: 'Bảo Lộc', price: 360 },
    { kind: 'chest', name: 'Khí Vận', price: 0 },
    { kind: 'air', name: 'Sân Bay', price: 0 },
    { kind: 'prop', group: 6, name: 'Hội An', price: 380 },
    { kind: 'prop', group: 6, name: 'Lý Sơn', price: 400 },
    { kind: 'chance', name: 'Cơ Hội', price: 0 },
    { kind: 'prop', group: 6, name: 'Bà Nà', price: 420 },
    { kind: 'beach', name: 'Lăng Cô', price: 200 },
    { kind: 'prop', group: 7, name: 'Đà Lạt', price: 460 },
    { kind: 'prop', group: 7, name: 'Đà Nẵng', price: 520 },
  ],
};

// Reuse templates for remaining regions with region-authentic names
BOARD_BY_MAP.taybac = BOARD_BY_MAP.dongbac.map((t, i) => {
  const names = {
    1: 'Lào Cai', 3: 'Yên Bái', 5: 'Hồ Ba Bể', 6: 'Điện Biên', 7: 'Lai Châu',
    9: 'Sơn La', 11: 'Hòa Bình', 12: 'Phú Thọ', 13: 'Hồ Tây', 14: 'Vĩnh Phúc', 15: 'Tam Đảo',
    17: 'Ninh Bình', 19: 'Nam Định', 20: 'Thái Bình', 21: 'Cát Bà', 22: 'Hưng Yên',
    25: 'Hà Nam', 26: 'Mộc Châu', 28: 'Sa Pa', 29: 'Đồ Sơn', 30: 'Tràng An', 31: 'Hà Nội',
  };
  return names[i] ? { ...t, name: names[i] } : { ...t };
});

BOARD_BY_MAP.bactrung = BOARD_BY_MAP.namtrung.map((t, i) => {
  const names = {
    1: 'Thanh Hóa', 3: 'Nghệ An', 5: 'Cửa Lò', 6: 'Hà Tĩnh', 7: 'Kỳ Anh',
    9: 'Đồng Hới', 11: 'Phong Nha', 12: 'Quảng Trị', 13: 'Thiên Cầm', 14: 'Đông Hà', 15: 'A Lưới',
    17: 'Huế', 19: 'Lăng Cô', 20: 'Tam Điệp', 21: 'Nhật Lệ', 22: 'Sầm Sơn',
    25: 'Vinh', 26: 'Cửa Việt', 28: 'Hương Sơn', 29: 'Thuận An', 30: 'Cố Đô Huế', 31: 'Đà Nẵng',
  };
  return names[i] ? { ...t, name: names[i] } : { ...t };
});

BOARD_BY_MAP.dongnam = BOARD_BY_MAP.mientay.map((t, i) => {
  const names = {
    1: 'Tây Ninh', 3: 'Bình Phước', 5: 'Vũng Tàu', 6: 'Bình Dương', 7: 'Thủ Dầu Một',
    9: 'Biên Hòa', 11: 'Đồng Nai', 12: 'Bà Rịa', 13: 'Long Hải', 14: 'Cần Giờ', 15: 'Củ Chi',
    17: 'Thủ Đức', 19: 'Tân An', 20: 'Nhơn Trạch', 21: 'Hồ Tràm', 22: 'Long Khánh',
    25: 'Dĩ An', 26: 'Thuận An', 28: 'Bến Thành', 29: 'Côn Đảo', 30: 'Phú Mỹ Hưng', 31: 'TP.HCM',
  };
  return names[i] ? { ...t, name: names[i] } : { ...t };
});

// Thẻ Cơ Hội (chance)
const CHANCE_CARDS = [
  { art: 8, text: 'Trúng số độc đắc: Nhận 300 xu từ ngân hàng!', effect: 'cash', amount: 300 },
  { art: 1, text: 'Thưởng dự án xuất sắc: Nhận 200 xu.', effect: 'cash', amount: 200 },
  { art: 22, text: 'Vé bay ưu đãi: Nhận 1 vé bay miễn phí cho lượt sau!', effect: 'ticket' },
  { art: 6, text: 'Thẻ đặc xá: Giữ thẻ này để ra tù miễn phí!', effect: 'jailCard' },
  { art: 16, text: 'Bảo hiểm tặng kèm: Chọn 1 ô đất để bảo vệ miễn phí!', effect: 'shield' },
  { art: 41, text: 'Xây dựng miễn phí: Chọn 1 ô đất của bạn để lên 1 cấp!', effect: 'freebuild' },
  { art: 15, text: 'Lễ hội đường phố: Chọn 1 ô đất để tổ chức Lễ Hội!', effect: 'festival' },
  { art: 26, text: 'Động đất nhẹ: Chọn 1 ô đất đối thủ để hạ 1 cấp nhà!', effect: 'quake' },
  { art: 42, text: 'Cúp điện đột xuất: Chọn 1 ô đối thủ mất tiền thuê 2 vòng!', effect: 'blackout' },
  { art: 18, text: 'Vượt đèn đỏ: Nộp phạt giao thông 120 xu.', effect: 'cash', amount: -120 },
  { art: 21, text: 'Vi phạm hành chính: Đưa thẳng vào Nhà Tù!', effect: 'jail' },
  { art: 2, text: 'Bay thẳng về Xuất Phát và nhận lương!', effect: 'gotoStart' },
  { art: 13, text: 'Chúc mừng sinh nhật: Mỗi người chơi khác tặng bạn 60 xu!', effect: 'fromAll', amount: 60 },
  { art: 46, text: 'Lùi lại 3 bước để kiểm tra sổ đỏ.', effect: 'stepBack', steps: -3 },
];

// Thẻ Khí Vận (chest)
const CHEST_CARDS = [
  { art: 1, text: 'Hoàn thuế cuối năm: Nhận 250 xu.', effect: 'cash', amount: 250 },
  { art: 28, text: 'Đập heo đất tiết kiệm: Nhận 180 xu.', effect: 'cash', amount: 180 },
  { art: 36, text: 'Quán phở gia truyền đắt khách: Nhận 150 xu.', effect: 'cash', amount: 150 },
  { art: 32, text: 'Tiệc bánh kem cùng bạn bè: Chi 80 xu.', effect: 'cash', amount: -80 },
  { art: 31, text: 'Đóng học phí đầu năm: Chi 100 xu.', effect: 'cash', amount: -100 },
  { art: 30, text: 'Mua đồ chơi mới: Chi 60 xu.', effect: 'cash', amount: -60 },
  { art: 38, text: 'Vận may mỉm cười: Nhận 220 xu!', effect: 'cash', amount: 220 },
  { art: 6, text: 'Bạn thân bảo lãnh: Nhận 1 thẻ ra tù miễn phí.', effect: 'jailCard' },
  { art: 16, text: 'Gói bảo hiểm vàng: Chọn 1 ô đất để bảo hiểm!', effect: 'shield' },
  { art: 22, text: 'Trúng vé du lịch nội địa: Nhận 1 vé bay miễn phí!', effect: 'ticket' },
  { art: 14, text: 'Đi chùa cầu an: Nhận lộc đầu năm 120 xu.', effect: 'cash', amount: 120 },
  { art: 41, text: 'Hỗ trợ sửa nhà: Chọn 1 ô đất của bạn để nâng 1 cấp miễn phí!', effect: 'freebuild' },
  { art: 13, text: 'Lì xì cả bàn: Trả mỗi người chơi khác 40 xu.', effect: 'toAll', amount: 40 },
  { art: 2, text: 'Về Xuất Phát nhận lương 300 xu!', effect: 'gotoStart' },
];

// Danh sách thẻ nâng cấp (khớp kl/Cl/Sl trong frontend)
const PERKS_CATALOG = [
  { id: 16, tier: 1, name: 'Bảo Hiểm Đất', desc: 'Bảo vệ 1 ô đất khỏi mua lại hoặc thiên tai.' },
  { id: 23, tier: 2, name: 'Xúc Xắc Như Ý', desc: 'Mỗi vài vòng được tự chọn số điểm đổ.' },
  { id: 26, tier: 2, name: 'Chấn Động', desc: 'Gây động đất hạ 1 cấp nhà đối thủ.' },
  { id: 27, tier: 3, name: 'Hồi Sinh', desc: 'Tự động thoát phá sản 1 lần với 800 xu.' },
  { id: 47, tier: 2, name: 'Thương Gia', desc: 'Miễn tiền thuê khi ghé ô đất đắt giá.' },
  { id: 53, tier: 1, name: 'Thẻ Thông Hành', desc: 'Miễn tiền thuê lần đầu đi vào đất đối thủ.' },
  { id: 54, tier: 2, name: 'Đặc Quyền 2 Vòng', desc: 'Giảm áp lực tiền thuê khi khởi đầu.' },
  { id: 57, tier: 2, name: 'Chia Đôi Hóa Đơn', desc: 'Chia sẻ một phần tiền thuê cho đồng đội.' },
];

const BOT_PROFILES = [
  {
    name: 'Máy An',
    outfit: { gender: 0, f: { head: 1, cloak: 1, shoes: 1 }, m: { head: 1, cloak: 1, shoes: 1 }, frame: false, medal: false, dice: 0, house: 0, arena: 0, pet: 0, title: 0 },
  },
  {
    name: 'Máy Bình',
    outfit: { gender: 1, f: { head: 2, cloak: 2, shoes: 2 }, m: { head: 2, cloak: 2, shoes: 2 }, frame: false, medal: false, dice: 0, house: 0, arena: 0, pet: 0, title: 0 },
  },
  {
    name: 'Máy Chi',
    outfit: { gender: 0, f: { head: 3, cloak: 3, shoes: 3 }, m: { head: 3, cloak: 3, shoes: 3 }, frame: false, medal: false, dice: 0, house: 0, arena: 0, pet: 0, title: 0 },
  },
  {
    name: 'Máy Dũng',
    outfit: { gender: 1, f: { head: 4, cloak: 4, shoes: 4 }, m: { head: 4, cloak: 4, shoes: 4 }, frame: false, medal: false, dice: 0, house: 0, arena: 0, pet: 0, title: 0 },
  },
];

function defaultOutfit() {
  return {
    gender: 0,
    f: { head: 0, cloak: 0, shoes: 0 },
    m: { head: 0, cloak: 0, shoes: 0 },
    frame: false,
    medal: false,
    dice: 0,
    house: 0,
    arena: 0,
    pet: 0,
    title: 0,
  };
}

function sanitizeOutfit(input) {
  const cleanPart = (p) => ({
    head: Number.isFinite(p?.head) ? p.head : 0,
    cloak: Number.isFinite(p?.cloak) ? p.cloak : 0,
    shoes: Number.isFinite(p?.shoes) ? p.shoes : 0,
  });
  return {
    gender: input?.gender === 1 ? 1 : 0,
    f: cleanPart(input?.f),
    m: cleanPart(input?.m),
    frame: input?.frame === true,
    medal: input?.medal === true,
    dice: Number.isFinite(input?.dice) ? input.dice : 0,
    house: Number.isFinite(input?.house) ? input.house : 0,
    arena: Number.isFinite(input?.arena) ? input.arena : 0,
    pet: Number.isFinite(input?.pet) ? input.pet : 0,
    title: Number.isFinite(input?.title) ? input.title : 0,
  };
}

module.exports = {
  PLAYER_COLORS,
  RENT_MULT,
  BEACH_RENTS,
  FESTIVAL_MULT,
  LEVEL_NAMES,
  MAPS,
  BOARD_BY_MAP,
  CHANCE_CARDS,
  CHEST_CARDS,
  PERKS_CATALOG,
  BOT_PROFILES,
  defaultOutfit,
  sanitizeOutfit,
};
