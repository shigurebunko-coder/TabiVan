export const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const fmt = (n) => n.toLocaleString('en-US')
export const duration = (m) =>
  m >= 60 ? Math.floor(m / 60) + '小时' + (m % 60 ? (m % 60) + '分' : '') : m + '分钟'
export const pad = (m) => String(m).padStart(2, '0')
export const clock = (m) => (m >= 1440 ? '次日 ' : '') + pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60)
export const dateStr = (d) =>
  d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
export const dayAfter = (d, x = 1) => new Date(new Date(d).getTime() + x * 86400000)
export const today = () => dateStr(new Date(Date.now() + 9 * 36e5))
export const weekend = () => dateStr(dayAfter(today(), (6 - new Date(today()).getUTCDay() + 7) % 7))
export const showDay = (iso, weekday = false) => {
  const d = new Date(iso)
  return (
    d.getUTCMonth() +
    1 +
    '月' +
    d.getUTCDate() +
    '日' +
    (weekday ? ' 周' + '日一二三四五六'[d.getUTCDay()] : '')
  )
}
export const showPair = (iso) =>
  showDay(iso) +
  ' – ' +
  (new Date(iso).getUTCMonth() === dayAfter(iso).getUTCMonth()
    ? dayAfter(iso).getUTCDate() + '日'
    : showDay(dayAfter(iso)))
export const url = (p) =>
  p.demo
    ? ''
    : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.lat + ',' + p.lng)
export const photo = (cover) => 'assets/covers/' + cover + '.svg'
export const origins = [
  { id: 'tokyo', name: '东京', jp: '東京駅', lat: 35.6812, lng: 139.7671 },
  { id: 'yokohama', name: '横滨', jp: '横浜駅', lat: 35.466, lng: 139.622 },
  { id: 'omiya', name: '埼玉', jp: '大宮駅', lat: 35.906, lng: 139.624 },
  { id: 'chiba', name: '千叶', jp: '千葉駅', lat: 35.613, lng: 140.113 },
  { id: 'mito', name: '水户', jp: '水戸駅', lat: 36.37, lng: 140.477 },
  { id: 'maebashi', name: '前桥', jp: '前橋駅', lat: 36.383, lng: 139.072 },
  { id: 'utsunomiya', name: '宇都宫', jp: '宇都宮駅', lat: 36.559, lng: 139.899 },
  { id: 'nagoya', name: '名古屋', jp: '名古屋駅', lat: 35.171, lng: 136.883 },
  { id: 'osaka', name: '大阪', jp: '大阪駅', lat: 34.702, lng: 135.496 },
  { id: 'sendai', name: '仙台', jp: '仙台駅', lat: 38.26, lng: 140.882 },
  { id: 'fukuoka', name: '福冈', jp: '博多駅', lat: 33.59, lng: 130.42 },
  { id: 'sapporo', name: '札幌', jp: '札幌駅', lat: 43.068, lng: 141.351 },
]
export const labels = {
  bath: '洗浴',
  food: '美食',
  shop: '补给',
  view: '观光',
  base: '车中泊',
  home: '出发地',
}
export const icons = {
  bath: 'Hot',
  food: 'Utensils',
  view: 'Camera',
  shop: 'ShoppingBasket',
  base: 'Van',
  home: 'Home',
  海景: 'Waves',
  山景: 'MountainSnow',
  温泉: 'Hot',
  淋浴: 'ShowerHead',
  宠物友好: 'PawPrint',
  电源: 'PlugZap',
  '24h 卫生间': 'Toilet',
  湖景: 'Waves',
  餐饮: 'Utensils',
  补给: 'ShoppingBasket',
  自带温泉: 'Hot',
  卫生间: 'Toilet',
  'Wi-Fi': 'Wifi',
  供水: 'Droplets',
  加油站: 'Fuel',
  狗狗活动区: 'PawPrint',
}
