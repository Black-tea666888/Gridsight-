// Example energy and industrial sites. Coordinates are approximate centres.
export const PRESETS = [
  { name: 'Bhadla Solar Park, India', zh: '印度 Bhadla 太陽能園區', type: 'solar', lat: 27.50, lon: 71.95, side: 10, before: '2017-02-15', after: '2020-02-15' },
  { name: 'Benban Solar Park, Egypt', zh: '埃及 Benban 太陽能園區', type: 'solar', lat: 24.43, lon: 32.71, side: 10, before: '2017-03-01', after: '2019-12-01' },
  { name: 'Noor Ouarzazate, Morocco', zh: '摩洛哥 Noor 太陽能電廠', type: 'solar', lat: 31.02, lon: -6.87, side: 5, before: '2017-01-15', after: '2020-01-15' },
  { name: 'Topaz Solar Farm, USA', zh: '美國 Topaz 太陽能電廠', type: 'solar', lat: 35.38, lon: -120.07, side: 10, before: '2018-06-01', after: '2024-06-01' },
  { name: 'Alta Wind Energy Center, USA', zh: '美國 Alta 風力發電場', type: 'wind', lat: 35.07, lon: -118.35, side: 10, before: '2018-05-01', after: '2024-05-01' },
  { name: 'Qigu salt-field solar, Tainan, Taiwan', zh: '台南七股鹽田光電', type: 'solar', lat: 23.13, lon: 120.09, side: 3, before: '2019-11-01', after: '2023-11-01' },
  { name: 'Changhua Coastal Industrial Park, Taiwan', zh: '彰化濱海工業區', type: 'solar', lat: 24.12, lon: 120.42, side: 5, before: '2018-10-01', after: '2023-10-01' },
  { name: 'Micron megafab site, Clay NY, USA', zh: '美光紐約晶圓廠工地', type: 'construction', lat: 43.19, lon: -76.17, side: 3, before: '2024-09-01', after: '2026-09-15' },
  { name: 'TSMC Arizona fab site, USA', zh: '台積電亞利桑那廠', type: 'construction', lat: 33.775, lon: -112.158, side: 3, before: '2020-12-01', after: '2024-12-01' },
  { name: 'JASM (TSMC Kumamoto), Japan', zh: '台積電熊本廠（JASM）', type: 'construction', lat: 32.885, lon: 130.845, side: 3, before: '2021-10-20', after: '2025-10-20' },
];

/** Example name in the visitor's language. */
export const presetName = (p, lang) => (lang === 'zh' && p.zh) || p.name;
