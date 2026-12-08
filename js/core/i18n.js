// English / Traditional Chinese strings.

export const STRINGS = {
  en: {
    tagline: 'Satellite change monitoring for energy sites',
    navAnalyze: 'Analyze', navSites: 'My sites', navSeries: 'Trends', navMethods: 'Method & limits',
    areaTitle: 'Choose an area',
    areaHelp: 'Click the map to centre the area, pick a preset site, or type coordinates.',
    presets: 'Example energy sites', presetPick: 'Pick an example…', presetNote: 'Locations are approximate.',
    sideKm: 'Area size', search: 'Search a place', searchPh: 'City or coordinates (lat, lon)', go: 'Go',
    bboxLabel: 'Bounding box (W, S, E, N)', apply: 'Apply',
    datesTitle: 'Pick two dates',
    before: 'Before', after: 'After', windowDays: 'Search window (± days)', maxCloud: 'Max cloud cover (%)',
    sensitivity: 'Sensitivity', sensLow: 'Low', sensMed: 'Medium', sensHigh: 'High',
    run: 'Run analysis', cancel: 'Cancel', running: 'Working…',
    stepSearch: 'Searching satellite catalogues', stepRead: 'Reading imagery', stepCompare: 'Comparing scenes', stepDone: 'Done',
    resultTitle: 'Result',
    emptyResult: 'Choose an area and two dates, then run the analysis. Imagery comes from free Sentinel-2 data (10 m pixels).',
    changed: 'Changed area', changedOfValid: 'of clear pixels', validPx: 'Clear pixels',
    built: 'New built / panel surface', vegLoss: 'Vegetation loss', vegGain: 'Vegetation gain', water: 'Water change', other: 'Other change', invalid: 'Cloud / no data',
    ndvi: 'Mean NDVI', ndbi: 'Mean NDBI', scene: 'Scene', cloud: 'cloud', catalogue: 'Catalogue',
    layerChange: 'Change overlay', layerBefore: 'Before image', layerAfter: 'After image', layerNone: 'No image', opacity: 'Opacity',
    exportCsv: 'CSV', exportGeo: 'GeoJSON', exportPng: 'Report PNG', copyLink: 'Copy link', linkCopied: 'Link copied',
    saveSite: 'Save as monitored site',
    sitesTitle: 'Monitored sites',
    sitesEmpty: 'No sites yet. Run an analysis and save the area, or import a backup.',
    siteName: 'Name', siteType: 'Type', threshold: 'Alert when change ≥ (%)', baseline: 'Baseline date', notes: 'Notes',
    save: 'Save', del: 'Delete', checkNow: 'Check now', checkAll: 'Check all due', open: 'Open', ack: 'Dismiss alert',
    lastCheck: 'Last check', never: 'never', alertOn: 'Change above threshold', ok: 'Within threshold', due: 'Due for check',
    importBtn: 'Import backup', exportBtn: 'Export backup', imported: 'Imported {n} sites',
    confirmDelete: 'Delete this site and its history?', yes: 'Delete', no: 'Keep',
    seriesTitle: 'Monthly trend',
    seriesHelp: 'One clear scene per month, up to 24 points. Uses the current area.',
    from: 'From', to: 'To', points: 'Max points', runSeries: 'Build trend', exportSeriesCsv: 'Trend CSV',
    seriesEmpty: 'No trend yet.', noScene: 'no clear scene',
    types: { solar: 'Solar', wind: 'Wind', hydro: 'Hydro', thermal: 'Thermal', nuclear: 'Nuclear', substation: 'Substation / grid', storage: 'Storage', construction: 'Construction', other: 'Other' },
    errors: {
      noBefore: 'No clear scene found near the before date. Widen the window or raise max cloud.',
      noAfter: 'No clear scene found near the after date. Widen the window or raise max cloud.',
      crsMismatch: 'The two dates fall in different map zones for this area. Move the area slightly or pick other dates.',
      sameScene: 'Both dates matched the same scene. Pick dates further apart.',
      network: 'Could not reach the satellite catalogues or imagery. Check your connection and try again.',
      area: 'Area must be under 20 × 20 km.',
      dates: 'The after date must be later than the before date.',
      generic: 'Something went wrong: {msg}',
    },
    footer: 'Contains modified Copernicus Sentinel data. Results are indicative screening, not survey-grade measurements.',
    langBtn: '中文',
  },
  zh: {
    tagline: '能源場站的衛星變化監測',
    navAnalyze: '分析', navSites: '我的場站', navSeries: '趨勢', navMethods: '方法與限制',
    areaTitle: '選擇範圍',
    areaHelp: '點地圖設定中心、選擇範例場站，或輸入座標。',
    presets: '範例能源場站', presetPick: '選擇範例…', presetNote: '位置為概略值。',
    sideKm: '範圍大小', search: '搜尋地點', searchPh: '城市或座標（緯度, 經度）', go: '前往',
    bboxLabel: '邊界框（西, 南, 東, 北）', apply: '套用',
    datesTitle: '選擇兩個日期',
    before: '之前', after: '之後', windowDays: '搜尋區間（± 天）', maxCloud: '最大雲量（%）',
    sensitivity: '靈敏度', sensLow: '低', sensMed: '中', sensHigh: '高',
    run: '開始分析', cancel: '取消', running: '處理中…',
    stepSearch: '搜尋衛星目錄', stepRead: '讀取影像', stepCompare: '比對影像', stepDone: '完成',
    resultTitle: '結果',
    emptyResult: '選好範圍與兩個日期後開始分析。影像來自免費的 Sentinel-2（10 公尺解析度）。',
    changed: '變化面積', changedOfValid: '占清晰像素', validPx: '清晰像素',
    built: '新增建物／光電板', vegLoss: '植被減少', vegGain: '植被增加', water: '水體變化', other: '其他變化', invalid: '雲／無資料',
    ndvi: '平均 NDVI', ndbi: '平均 NDBI', scene: '影像', cloud: '雲量', catalogue: '資料來源',
    layerChange: '變化圖層', layerBefore: '之前影像', layerAfter: '之後影像', layerNone: '不顯示影像', opacity: '透明度',
    exportCsv: 'CSV', exportGeo: 'GeoJSON', exportPng: '報告 PNG', copyLink: '複製連結', linkCopied: '已複製連結',
    saveSite: '儲存為監測場站',
    sitesTitle: '監測場站',
    sitesEmpty: '還沒有場站。分析後儲存範圍，或匯入備份。',
    siteName: '名稱', siteType: '類型', threshold: '變化 ≥ 多少 % 時警示', baseline: '基準日期', notes: '備註',
    save: '儲存', del: '刪除', checkNow: '立即檢查', checkAll: '檢查所有到期場站', open: '開啟', ack: '解除警示',
    lastCheck: '上次檢查', never: '從未', alertOn: '變化超過門檻', ok: '在門檻內', due: '需要檢查',
    importBtn: '匯入備份', exportBtn: '匯出備份', imported: '已匯入 {n} 個場站',
    confirmDelete: '確定刪除這個場站與紀錄？', yes: '刪除', no: '保留',
    seriesTitle: '每月趨勢',
    seriesHelp: '每月取一張清晰影像，最多 24 點，使用目前的範圍。',
    from: '起', to: '迄', points: '最多點數', runSeries: '建立趨勢', exportSeriesCsv: '趨勢 CSV',
    seriesEmpty: '尚無趨勢。', noScene: '無清晰影像',
    types: { solar: '太陽能', wind: '風力', hydro: '水力', thermal: '火力', nuclear: '核能', substation: '變電所／電網', storage: '儲能', construction: '工地', other: '其他' },
    errors: {
      noBefore: '「之前」日期附近找不到清晰影像，請放寬搜尋區間或提高雲量上限。',
      noAfter: '「之後」日期附近找不到清晰影像，請放寬搜尋區間或提高雲量上限。',
      crsMismatch: '兩個日期的影像落在不同的地圖分區，請稍微移動範圍或改選日期。',
      sameScene: '兩個日期對到同一張影像，請拉開日期。',
      network: '無法連到衛星目錄或影像，請確認網路後再試。',
      area: '範圍需小於 20 × 20 公里。',
      dates: '「之後」日期需晚於「之前」日期。',
      generic: '發生錯誤：{msg}',
    },
    footer: '含修改後的 Copernicus Sentinel 資料。結果僅供初步篩查，非測量級數據。',
    langBtn: 'EN',
  },
};

export function makeT(lang) {
  const dict = STRINGS[lang] || STRINGS.en;
  return (key, vars) => {
    const val = key.split('.').reduce((o, k) => (o == null ? o : o[k]), dict);
    const s = val ?? key.split('.').reduce((o, k) => (o == null ? o : o[k]), STRINGS.en) ?? key;
    return typeof s === 'string' && vars ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : s;
  };
}

export function detectLang(saved, navLang) {
  if (saved === 'en' || saved === 'zh') return saved;
  return /^zh/i.test(navLang || '') ? 'zh' : 'en';
}
