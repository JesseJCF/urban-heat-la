/*
 * LA Land Surface Temperature / Heat Index Viewer — Earth Engine App
 * v2.3 — Download popup now exports each layer's RAW, unconverted
 * source data (native units — Kelvin for LST, Celsius for Air Temp and
 * Heat Index) rather than the Fahrenheit values shown on the map, and
 * labels each option with its unit (e.g. "LST (K)"). Each option also
 * reports the exact source asset ID it pulled from. The combined
 * "All Layers" download option has been removed — one option per
 * source layer only.
 *
 * Heat Index uses a continuous ramp built from NWS Heat Index Chart
 * colors (green -> yellow -> orange -> red -> magenta) instead of its
 * old generic palette. The map itself is NOT classified/discrete —
 * but the click-to-sample tool still reports which NWS risk category
 * (Caution, Extreme Caution, Danger, etc.) a sampled mean value falls
 * into, using the same thresholds the chart is based on. LST and Air
 * Temperature are unchanged (continuous, as before).
 *
 * Only one raster is ever shown on the map at a time. Switching layers
 * also swaps the legend, the acquisition-date readout, and the unit
 * used by the click-to-sample tool.
 *
 * Paste directly into the GEE Code Editor (code.earthengine.google.com).
 */

// ============================================================
// PART 1 — CONFIG, LAYER REGISTRY, ASSET LOADING
// ============================================================

var CONFIG = {
  aoi: ee.Geometry.Rectangle([-118.85, 33.62, -117.58, 34.37]),
  zoom: 11,
  defaultOpacity: 0.7,
  pixelSize: 70,       // meters — LST native resolution; also used as the
                        // reduceRegion scale for both layers for simplicity,
                        // and as the export scale for downloads
  sampleBoxSize: 350,  // meters (5 x 5 LST pixels)
  displayTimeZone: 'America/Los_Angeles',
  aboutText: 'Use this map to explore conditions over the Los Angeles ' +
    'region. "Land Surface Temperature" is derived from NASA\'s ' +
    'ECOSTRESS instrument and represents the temperature of the ground ' +
    'itself, not air temperature. "Air Temperature" is the ambient ' +
    'temperature at human height. "Heat Index" combines air temperature ' +
    'and humidity into a single "feels-like" value, shown here in the ' +
    'standard NWS Heat Index Chart risk categories rather than a ' +
    'continuous scale. Use the dropdown above the legend to switch ' +
    'between each layer, or the Download button (bottom-right) to save ' +
    'any layer\'s original source data as a GeoTIFF, in its native ' +
    'units (as stored in the source asset).'
};

var TURBO_PALETTE = [
  '30123b', '4145ab', '4675ed', '39a2fc', '1bcfd4',
  '24eca6', '61fc6c', 'a4fc3b', 'd1e834', 'f3c63a',
  'fe9b2d', 'f36315', 'd93806', 'a91301', '7a0403'
];

// 5-class NWS Heat Index Chart palette (Steadman 1979 / Rothfusz regression):
// Little/No Risk -> Caution -> Extreme Caution -> Danger -> Extreme Danger
var HEAT_INDEX_PALETTE = ['8fd694', 'f7ea48', 'f28c28', 'd8262c', '7a1c8c'];

// ColorBrewer/matplotlib "Spectral" ramp, reversed so it reads the way a
// temperature map conventionally should (blue = cooler, red = hotter).
// The un-reversed "Spectral" puts red at the LOW end, which reads
// backwards for temperature — flip AIR_TEMP_PALETTE.slice().reverse() if
// you actually want the un-reversed version.
var AIR_TEMP_PALETTE = [
  '5e4fa2', '3288bd', '66c2a5', 'abdda4', 'e6f598', 'ffffbf',
  'fee08b', 'fdae61', 'f46d43', 'd53e4f', '9e0142'
];

// Registry of switchable layers. Add a new entry here (plus its palette)
// to add a third/fourth layer later — nothing else in the app needs to
// change name-by-name. This registry also drives the download popup
// (Part 5) — any key added to LAYER_ORDER automatically gets its own
// download option, labeled with downloadLabel + its native sourceUnit.
//
// renderType controls how a layer is drawn on the map:
//   'continuous' (default) — linear ramp between min/max using palette
//   'classified'            — hard color breaks at `breaks` (display unit),
//                              `categoryLabels`/`palette` must have
//                              breaks.length + 1 entries
// Either way, the click-to-sample tool always reports the true continuous
// mean value (see displayImages), never a class number.
var LAYERS = {
  lst: {
    key: 'lst',
    label: 'Land Surface Temperature',
    downloadLabel: 'LST',                // short form used in the download popup
    type: 'folder',                      // many scenes; pick the newest
    source: 'projects/urban-heat-la/assets/ecostress_scenes',
    sourceUnit: 'K',                     // raw asset is Kelvin
    unit: 'F',
    renderType: 'continuous',
    min: 70,                             // was 22 (meant as °C) -> 71.6°F -> rounded to nearest 5
    max: 140,
    palette: TURBO_PALETTE,
    legendTitle: 'LST (\u00B0F)',
    legendTickCount: 5,
    opacity: 0.8
  },
  tair: {
    key: 'tair',
    label: 'Air Temperature',
    downloadLabel: 'Air Temperature',
    type: 'single',                      // one fixed asset
    source: 'projects/urban-heat-la/assets/tair_20260723T2139_UTC_C',
    sourceUnit: 'C',                     // raw asset is Celsius (see "_C" suffix)
    unit: 'F',
    renderType: 'continuous',
    min: 60,                             // was 15C -> 59F -> rounded to nearest 5
    max: 105,                            // was 40C -> 104F -> rounded to nearest 5
    palette: AIR_TEMP_PALETTE,
    legendTitle: 'Air Temp (\u00B0F)',
    legendTickCount: 5,
    opacity: 0.8
  },
  heatIndex: {
    key: 'heatIndex',
    label: 'Heat Index',
    downloadLabel: 'Heat Index',
    type: 'single',                      // one fixed asset
    source: 'projects/urban-heat-la/assets/heat_index_20260723T2139_UTC_C',
    sourceUnit: 'C',                     // raw asset is Celsius (see "_C" suffix)
    unit: 'F',
    renderType: 'continuous',            // map ramp is continuous again, but
                                          // still uses the NWS-inspired 5-stop
                                          // palette below as its color ramp
    min: 70,
    max: 105,
    palette: HEAT_INDEX_PALETTE,         // green -> yellow -> orange -> red -> magenta,
                                          // pulled from the NWS Heat Index Chart
    legendTitle: 'Heat Index (\u00B0F)',
    legendTickCount: 5,
    // Breaks/labels are NOT used for map classification anymore (the ramp
    // above is continuous), but they're kept here so the click-to-sample
    // tool can still report which NWS risk category a sampled mean value
    // falls into (see getCategoryLabel() + computeMeanValue()).
    breaks: [80, 90, 103, 125],
    categoryLabels: [
      'Little to No Risk (<80\u00B0F)',
      'Caution (80\u201390\u00B0F)',
      'Extreme Caution (90\u2013103\u00B0F)',
      'Danger (103\u2013125\u00B0F)',
      'Extreme Danger (125\u00B0F+)'
    ],
    opacity: 0.9
  }
};
var LAYER_ORDER = ['lst', 'tair', 'heatIndex'];
var LABEL_TO_KEY = {};
LAYER_ORDER.forEach(function (k) { LABEL_TO_KEY[LAYERS[k].label] = k; });

var activeKey = 'lst';
var displayImages = {};    // key -> ee.Image, continuous, Fahrenheit, band 'value'.
                             // Used for the map, legend, and click-to-sample tool.
var rawImages = {};        // key -> ee.Image, clipped to AOI, NATIVE/unconverted
                             // units (K or C) exactly as stored in the source
                             // asset, original band name preserved. Used ONLY
                             // by the download tool (Part 5).
var resolvedAssetIds = {}; // key -> exact source asset ID actually loaded (for
                             // 'folder' layers like lst, this is whichever scene
                             // was most recently loaded — resolved at init time).
var classifiedImages = {}; // key -> ee.Image, integer class 0..N, band 'class'
                            // only populated for renderType: 'classified' layers.
var mapLayers = {};       // key -> ui.Map.Layer
var opacityByLayer = {};  // key -> current opacity, seeded from each layer's own default
LAYER_ORDER.forEach(function (k) {
  opacityByLayer[k] = (LAYERS[k].opacity !== undefined) ? LAYERS[k].opacity : CONFIG.defaultOpacity;
});

/**
 * Extracts a UTC millis timestamp from an asset id/basename. Works for
 * either naming convention in use across these datasets
 * (YYYYMMDDTHHMM_UTC_kelvin or heat_index_YYYYMMDDTHHMM_UTC_C) since it
 * just looks for the YYYYMMDDTHHMM_UTC substring anywhere in the name,
 * rather than anchoring to the full string.
 */
function parseAcquisitionMillis(assetIdOrBasename) {
  var basename = assetIdOrBasename.split('/').pop();
  var match = basename.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})_UTC/);
  if (!match) return null;
  return Date.UTC(
    parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10),
    parseInt(match[4], 10), parseInt(match[5], 10)
  );
}

/** Enumerates IMAGE assets in a folder (plain IndexedFolder, not an ImageCollection). */
function listSceneAssets(folder) {
  var listing = ee.data.listAssets(folder, {});
  var scenes = [];
  (listing.assets || []).forEach(function (a) {
    if (a.type === 'IMAGE') {
      var id = a.name || a.id;
      scenes.push({ id: id, millis: parseAcquisitionMillis(id) });
    }
  });
  return scenes;
}

/**
 * Loads the raw ee.Image for a layer config: for 'folder' layers, picks
 * the most recent scene by filename timestamp; for 'single' layers,
 * loads the one fixed asset. Either way, system:time_start ends up set
 * from the filename so the rest of the app can rely on it, and the
 * exact resolved asset ID is stashed in resolvedAssetIds[cfg.key] so
 * the download tool can tell the user precisely which asset they got
 * (this matters most for 'folder' layers, where the specific scene
 * loaded can change over time).
 */
function loadRawImage(cfg) {
  var img, millis, assetId;
  if (cfg.type === 'folder') {
    var scenes = listSceneAssets(cfg.source);
    if (scenes.length === 0) {
      throw new Error('No scene assets found in ' + cfg.source);
    }
    scenes.sort(function (a, b) {
      var am = (a.millis === null) ? -Infinity : a.millis;
      var bm = (b.millis === null) ? -Infinity : b.millis;
      return bm - am;
    });
    assetId = scenes[0].id;
    img = ee.Image(assetId);
    millis = scenes[0].millis;
  } else {
    assetId = cfg.source;
    img = ee.Image(assetId);
    millis = parseAcquisitionMillis(assetId);
  }
  if (millis !== null) img = img.set('system:time_start', millis);
  resolvedAssetIds[cfg.key] = assetId;
  return img;
}

function kelvinToFahrenheit(img) {
  return img.subtract(273.15).multiply(9 / 5).add(32)
    .set('system:time_start', img.get('system:time_start'));
}

function celsiusToFahrenheit(img) {
  return img.multiply(9 / 5).add(32)
    .set('system:time_start', img.get('system:time_start'));
}

/**
 * Loads + clips a layer, caches the clipped RAW (native-unit, original
 * band name) version in rawImages[] for the download tool, then converts
 * to Fahrenheit and renames the band to 'value' for display purposes so
 * the legend/sampling code never has to know or care what the source
 * band was called.
 */
function buildDisplayImage(cfg) {
  var raw = loadRawImage(cfg);
  var clipped = raw.clip(CONFIG.aoi);
  rawImages[cfg.key] = clipped; // native units (K or C), original band name — download source

  var converted;
  if (cfg.sourceUnit === 'K') converted = kelvinToFahrenheit(clipped);
  else if (cfg.sourceUnit === 'C') converted = celsiusToFahrenheit(clipped);
  else converted = clipped; // already F
  return converted.rename('value').set('system:time_start', clipped.get('system:time_start'));
}

/**
 * Bins a continuous display-unit image into integer classes 0..N using
 * hard thresholds (cfg.breaks), for layers with renderType 'classified'.
 * Class 0 = below breaks[0]; class i = >= breaks[i-1] and < breaks[i];
 * class N (= breaks.length) = >= last break. This is a genuine discrete
 * classification (integer band), not a continuous ramp with more stops —
 * every pixel gets bucketed to exactly one of the N+1 categories.
 */
function buildClassifiedImage(cfg, continuousImg) {
  var classified = ee.Image(0);
  cfg.breaks.forEach(function (b, i) {
    classified = classified.where(continuousImg.gte(b), i + 1);
  });
  return classified.rename('class')
    .set('system:time_start', continuousImg.get('system:time_start'));
}

/**
 * Preloads every layer once at startup and adds each ui.Map.Layer to the
 * map immediately (only the active one shown). Switching later is then
 * just a setShown() toggle, not a reload.
 *
 * For classified layers, the MAP shows the classified (discrete) image,
 * but displayImages[] still holds the continuous version — that's what
 * the sampling tool reduces over, so "mean Heat Index" stays a real
 * temperature rather than an average of category numbers.
 */
function initLayers() {
  LAYER_ORDER.forEach(function (key) {
    var cfg = LAYERS[key];
    var img = buildDisplayImage(cfg); // also populates rawImages[key] + resolvedAssetIds[key]
    displayImages[key] = img;

    var sourceImg = img;
    var visParams = { min: cfg.min, max: cfg.max, palette: cfg.palette };

    if (cfg.renderType === 'classified') {
      var classifiedImg = buildClassifiedImage(cfg, img);
      classifiedImages[key] = classifiedImg;
      sourceImg = classifiedImg;
      // N+1 classes map exactly onto the N+1-color palette when
      // min=0, max=breaks.length (GEE spaces palette stops evenly
      // across [min, max], so integer stop i lands exactly on class i).
      visParams = { min: 0, max: cfg.breaks.length, palette: cfg.palette };
    }

    var layer = ui.Map.Layer(
      sourceImg, visParams, cfg.label, key === activeKey, opacityByLayer[key]
    );
    mapLayers[key] = layer;
    Map.layers().add(layer);
  });
}

// ============================================================
// PART 2 — PANEL: LAYER SELECTOR, INFO, OPACITY, LEGEND, ABOUT
// ============================================================

var panel = ui.Panel({
  style: { position: 'bottom-left', width: '300px', padding: '8px' }
});

// ---- Title + acquisition date, updated in place on every layer switch ----
var infoTitleLabel = ui.Label('', { fontWeight: 'bold', fontSize: '16px', margin: '4px 0 8px 0' });
var infoDateLabel = ui.Label('Acquisition: loading...', { fontSize: '12px', color: '555555', margin: '0 0 8px 0' });
var infoPanelContainer = ui.Panel([infoTitleLabel, infoDateLabel], ui.Panel.Layout.flow('vertical'));

function formatDate(millis) {
  if (millis === null || millis === undefined) return 'unknown (no timestamp on asset)';
  var d = ee.Date(millis);
  return d.format('MMM d, YYYY  h:mm a z', CONFIG.displayTimeZone).getInfo();
}

function updateInfoPanel(cfg, image) {
  infoTitleLabel.setValue(cfg.label);
  infoDateLabel.setValue('Acquisition: loading...');
  image.get('system:time_start').evaluate(function (millis) {
    infoDateLabel.setValue('Acquisition: ' + formatDate(millis));
  });
}

function formatValue(value, unit) {
  if (value === null || value === undefined) return 'N/A';
  return value.toFixed(1) + '\u00B0' + unit;
}

/**
 * For classified layers only: maps a continuous value to its category
 * label using the same breaks/order as buildClassifiedImage(), so the
 * sample readout and the map/legend can never disagree about which
 * category a given value falls into.
 */
function getCategoryLabel(cfg, value) {
  var classIndex = 0;
  cfg.breaks.forEach(function (b, i) {
    if (value >= b) classIndex = i + 1;
  });
  return cfg.categoryLabels[classIndex];
}

// ---- Layer selector — the one new control; everything else updates off it ----
var layerSelect = ui.Select({
  items: LAYER_ORDER.map(function (k) { return LAYERS[k].label; }),
  value: LAYERS[activeKey].label,
  onChange: function (label) { switchLayer(LABEL_TO_KEY[label]); },
  style: { stretch: 'horizontal', margin: '0 0 8px 0' }
});

// ---- Opacity slider — acts on whichever layer is active, and shows/restores
// that layer's own opacity (not a value shared across layers) on switch ----
var opacitySlider; // module-level so switchLayer() can update its displayed value

function createOpacitySlider() {
  var label = ui.Label('Layer Opacity', { fontSize: '12px', margin: '8px 0 2px 0' });
  opacitySlider = ui.Slider({
    min: 0, max: 1, value: opacityByLayer[activeKey], step: 0.05, style: { width: '260px' }
  });
  opacitySlider.onChange(function (value) {
    opacityByLayer[activeKey] = value;
    mapLayers[activeKey].setOpacity(value);
  });
  return ui.Panel([label, opacitySlider], ui.Panel.Layout.flow('vertical'));
}

// ---- Legend — cleared and rebuilt (not just re-styled) on every switch,
// since palette, min/max, and units all differ per layer. Classified
// layers get color-swatch + label rows; continuous layers keep the
// gradient bar + tick marks. ----
var legendPanel = ui.Panel({ style: { margin: '8px 0 4px 0' } });

function rebuildClassifiedLegend(cfg) {
  cfg.categoryLabels.forEach(function (label, i) {
    var swatch = ui.Label('', {
      backgroundColor: cfg.palette[i],
      padding: '8px',
      margin: '2px 6px 2px 0'
    });
    var text = ui.Label(label, { fontSize: '10px', margin: '3px 0' });
    legendPanel.add(ui.Panel({
      widgets: [swatch, text],
      layout: ui.Panel.Layout.flow('horizontal'),
      style: { width: '260px', maxWidth: '260px' }
    }));
  });
  legendPanel.add(ui.Label(
    'NWS Heat Index Chart categories (Steadman/Rothfusz apparent ' +
    'temperature). Not the separate, location-relative HeatRisk product.',
    { fontSize: '9px', color: '777777', margin: '4px 0 0 0', whiteSpace: 'wrap' }
  ));
}

function rebuildContinuousLegend(cfg) {
  var gradientBar = ui.Thumbnail({
    image: ee.Image.pixelLonLat().select(0),
    params: {
      bbox: [0, 0, 1, 0.1], dimensions: '260x12', format: 'png',
      min: 0, max: 1, palette: cfg.palette
    },
    style: { margin: '4px 0 0 0', width: '260px', maxWidth: '260px' }
  });
  legendPanel.add(gradientBar);

  var tickCount = cfg.legendTickCount || 3; // 3 -> [min, mid, max]; e.g. 5 -> matches a 5-stop palette
  var ticks = [];
  for (var i = 0; i < tickCount; i++) {
    var v = cfg.min + (i * (cfg.max - cfg.min)) / (tickCount - 1);
    ticks.push(Math.round(v * 10) / 10); // trim to 1 decimal for display only
  }
  var tickWidgets = ticks.map(function (t, i) {
    var style = { margin: '0px', fontSize: '10px' };
    if (i === ticks.length - 1) style.textAlign = 'right';
    else if (i > 0) { style.textAlign = 'center'; style.stretch = 'horizontal'; }
    return ui.Label(String(t), style);
  });
  legendPanel.add(ui.Panel({
    widgets: tickWidgets,
    layout: ui.Panel.Layout.flow('horizontal'),
    style: { width: '260px', maxWidth: '260px' }
  }));
  // Note: with 5 evenly-spaced ticks GEE's flex layout may not distribute
  // them perfectly — worth a visual check in the Code Editor and a tweak
  // to the stretch/margins above if they look bunched.
}

function rebuildLegend(cfg) {
  legendPanel.clear();
  legendPanel.add(ui.Label(cfg.legendTitle, { fontSize: '12px', fontWeight: 'bold' }));

  if (cfg.renderType === 'classified') {
    rebuildClassifiedLegend(cfg);
  } else {
    rebuildContinuousLegend(cfg);
  }
}

// ---- About panel (unchanged: floats beside the main panel) ----
var aboutContent = ui.Panel({
  style: {
    position: 'bottom-left', margin: '0 0 20px 320px', width: '280px',
    padding: '8px', backgroundColor: 'white', border: '1px solid dddddd', shown: false
  }
});
aboutContent.add(ui.Label('About This Map', { fontWeight: 'bold', fontSize: '13px' }));
aboutContent.add(ui.Label(CONFIG.aboutText, { fontSize: '11px', whiteSpace: 'wrap' }));
aboutContent.add(ui.Button({
  label: 'Close',
  onClick: function () { aboutContent.style().set('shown', false); },
  style: { margin: '6px 0 0 0' }
}));

function createAboutButton() {
  return ui.Button({
    label: '\u24D8',
    onClick: function () {
      var shown = aboutContent.style().get('shown');
      aboutContent.style().set('shown', !shown);
    },
    style: { margin: '8px 4px 0 0', padding: '0px', fontSize: '16px' }
  });
}

// ============================================================
// PART 3 — LAYER SWITCHING
// ============================================================

/**
 * Enforces "only one layer visible at a time": every other layer's
 * ui.Map.Layer is explicitly hidden before the target one is shown.
 * Also refreshes everything that's layer-specific: info panel, legend,
 * opacity, and the sample readout (which is reset rather than carried
 * over, since a Celsius heat-index reading and a Fahrenheit LST reading
 * aren't the same quantity).
 */
function switchLayer(newKey) {
  if (newKey === activeKey || !LAYERS[newKey]) return;

  LAYER_ORDER.forEach(function (k) { mapLayers[k].setShown(k === newKey); });
  mapLayers[newKey].setOpacity(opacityByLayer[newKey]);
  activeKey = newKey;

  // Reflect the new layer's own opacity in the slider without re-firing
  // onChange (which would otherwise overwrite opacityByLayer[newKey]).
  if (opacitySlider) opacitySlider.setValue(opacityByLayer[newKey], false);

  updateInfoPanel(LAYERS[newKey], displayImages[newKey]);
  rebuildLegend(LAYERS[newKey]);

  sampleValueLabel.style().set('fontWeight', 'normal');
  sampleValueLabel.setValue('(no region selected)');
}

// ============================================================
// PART 4 — SAMPLING TOOL, BOX DRAWING, TEMPERATURE DISPLAY
// ============================================================

var sampleBoxLayerName = 'Sample Box';

var sampleHeaderLabel = ui.Label(
  'Click the map to sample a 5\u00D75 pixel (350 m) box.',
  { fontSize: '12px', margin: '0 0 4px 0', textAlign: 'center', stretch: 'horizontal' }
);
var sampleValueLabel = ui.Label(
  '(no region selected)',
  { fontSize: '20px', fontWeight: 'normal', margin: '0px', textAlign: 'center', stretch: 'horizontal' }
);
var sampleTopPanel = ui.Panel({
  widgets: [sampleHeaderLabel, sampleValueLabel],
  style: {
    position: 'top-center', padding: '8px 14px',
    backgroundColor: 'white', border: '1px solid dddddd', textAlign: 'center'
  }
});

function drawSampleBox(box) {
  Map.layers().forEach(function (layer) {
    if (layer.getName() === sampleBoxLayerName) Map.layers().remove(layer);
  });
  var boxStyled = ee.FeatureCollection([ee.Feature(box)]).style({
    color: 'ffffff', fillColor: 'ffffff59', width: 2
  });
  Map.addLayer(boxStyled, {}, sampleBoxLayerName);
}

/**
 * Reduces over whichever layer is active right now — always the
 * CONTINUOUS image (displayImages), even for classified layers like
 * Heat Index, so the readout is a real mean temperature rather than an
 * average of category numbers. cfg/image are captured at click time, so
 * a mid-flight layer switch (unlikely, but possible if someone clicks
 * the dropdown immediately after clicking the map) can't make the
 * eventual readout mix units from two layers.
 */
function computeMeanValue(box) {
  var cfg = LAYERS[activeKey];
  var image = displayImages[activeKey];

  sampleValueLabel.style().set('fontWeight', 'bold');
  sampleValueLabel.setValue('Mean ' + cfg.label + ' (selected area): Sampling...');

  var meanDict = image.reduceRegion({
    reducer: ee.Reducer.mean(), geometry: box, scale: CONFIG.pixelSize, maxPixels: 1e6
  });

  meanDict.evaluate(function (result) {
    var v = result['value'];
    if (v === null || v === undefined) {
      sampleValueLabel.setValue('Mean ' + cfg.label + ' (selected area): no data here.');
      return;
    }
    var text = 'Mean ' + cfg.label + ' (selected area): ' + formatValue(v, cfg.unit);
    // Category lookup is keyed off cfg.breaks/categoryLabels being present,
    // not off renderType — Heat Index reports its NWS category in the
    // sampler even though the map itself now renders as a continuous ramp.
    if (cfg.breaks && cfg.categoryLabels) {
      text += ' \u2014 ' + getCategoryLabel(cfg, v);
    }
    sampleValueLabel.setValue(text);
  });
}

function createSamplingTool() {
  Map.onClick(function (coords) {
    var center = ee.Geometry.Point([coords.lon, coords.lat]);
    var half = CONFIG.sampleBoxSize / 2;
    var box = center.buffer(half).bounds();
    drawSampleBox(box);
    computeMeanValue(box);
  });
}

// ============================================================
// PART 5 — DOWNLOAD TOOL (bottom-right button + source picker popup)
// ============================================================

// Status line (becomes a clickable link once a link is ready) plus a
// small secondary line showing exactly which source asset it came from.
// Both are shared/reused across all option buttons rather than one pair
// per button, so only one download link is "live" in the popup at a
// time and there's no ambiguity about which file a click will fetch.
var downloadStatusLabel = ui.Label('', {
  fontSize: '11px',
  fontWeight: 'bold',
  margin: '6px 0 0 0',
  whiteSpace: 'wrap'
});
var downloadAssetLabel = ui.Label('', {
  fontSize: '9px',
  color: '777777',
  margin: '2px 0 0 0',
  whiteSpace: 'wrap'
});

/**
 * Generates a GeoTIFF download link for the chosen layer's RAW, native-
 * unit source data (rawImages[key] — Kelvin for LST, Celsius for Air
 * Temp/Heat Index; original band name, unconverted values) and turns
 * downloadStatusLabel into a clickable link (via setUrl — NOT a style
 * property; ui.Label exposes targetUrl through its own setUrl()/getUrl()
 * methods, separate from style()) once it's ready. Also reports the
 * exact source asset ID that was used.
 *
 * getDownloadURL() is a synchronous network round trip (no async
 * callback like evaluate()), so every option button is disabled for its
 * duration to prevent overlapping requests, and the call is wrapped in
 * try/catch since Earth Engine throws rather than erroring gracefully
 * when a request exceeds the download size limit.
 */
function onDownloadOption(key) {
  LAYER_ORDER.forEach(function (k) { downloadOptionButtons[k].setDisabled(true); });
  downloadStatusLabel.setUrl(null);
  downloadStatusLabel.setValue('Generating link\u2026');
  downloadAssetLabel.setValue('');

  try {
    var cfg = LAYERS[key];
    var image = rawImages[key];          // native units, unconverted, original band name
    var assetId = resolvedAssetIds[key]; // exact asset actually loaded
    var filenamePrefix = assetId.split('/').pop(); // use the real asset basename as the filename

    var url = image.getDownloadURL({
      name: filenamePrefix,
      region: CONFIG.aoi,
      scale: CONFIG.pixelSize,
      crs: 'EPSG:4326', // plain lat/lon, opens without reprojection in QGIS/ArcGIS
      format: 'GEO_TIFF'
    });

    downloadStatusLabel.setUrl(url);
    downloadStatusLabel.setValue(
      'Ready \u2014 click here to download: ' + cfg.downloadLabel + ' (' + cfg.sourceUnit + ')'
    );
    downloadAssetLabel.setValue('Source asset: ' + assetId);
  } catch (err) {
    downloadStatusLabel.setValue(
      'Export failed \u2014 the selection likely exceeds the download ' +
      'size limit. Try again, or use Export.image.toDrive() from the ' +
      'Code Editor for a larger area.'
    );
  } finally {
    LAYER_ORDER.forEach(function (k) { downloadOptionButtons[k].setDisabled(false); });
  }
}

function makeDownloadOptionButton(key) {
  var cfg = LAYERS[key];
  return ui.Button({
    label: cfg.downloadLabel + ' (' + cfg.sourceUnit + ')',
    onClick: function () { onDownloadOption(key); },
    style: { stretch: 'horizontal', margin: '2px 0' }
  });
}

// One option button per registered layer — built from LAYER_ORDER so a
// new layer added to Part 1 automatically gets a download option here,
// labeled with its own native unit, with no further wiring needed.
var downloadOptionButtons = {};
LAYER_ORDER.forEach(function (key) {
  downloadOptionButtons[key] = makeDownloadOptionButton(key);
});

var downloadPopup = ui.Panel({
  widgets: LAYER_ORDER
    .map(function (key) { return downloadOptionButtons[key]; })
    .concat([downloadStatusLabel, downloadAssetLabel]),
  style: {
    position: 'bottom-right',
    margin: '0 0 44px 0', // sits just above the toggle button below
    width: '230px',
    padding: '8px',
    backgroundColor: 'white',
    border: '1px solid dddddd',
    shown: false
  }
});
downloadPopup.insert(0, ui.Label('Download Source Data (GeoTIFF)', {
  fontWeight: 'bold', fontSize: '12px', margin: '0 0 6px 0'
}));

var downloadToggleButton = ui.Button({
  label: 'Download \u25BE',
  onClick: function () {
    var shown = downloadPopup.style().get('shown');
    downloadPopup.style().set('shown', !shown);
  },
  style: { position: 'bottom-right' }
});

// ============================================================
// APP INITIALIZATION
// ============================================================

function initApp() {
  Map.clear();
  Map.setOptions('HYBRID');
  Map.style().set('cursor', 'crosshair');

  initLayers(); // loads + adds all layers; only 'lst' shown initially

  panel.add(infoPanelContainer);
  panel.add(layerSelect);
  panel.add(createOpacitySlider());
  panel.add(legendPanel);
  panel.add(createAboutButton());

  updateInfoPanel(LAYERS[activeKey], displayImages[activeKey]);
  rebuildLegend(LAYERS[activeKey]);

  createSamplingTool();

  Map.add(panel);
  Map.add(sampleTopPanel);
  Map.add(aboutContent);
  Map.add(downloadPopup);
  Map.add(downloadToggleButton);

  Map.centerObject(CONFIG.aoi, CONFIG.zoom);
}

initApp();
