/*
 * ECOSTRESS Land Surface Temperature Viewer — Earth Engine App
 * v1.0 — implements ECOSTRESS_EE_App_Specification_v1
 *
 * Reads a preprocessed ECOSTRESS Kelvin LST asset, converts to Fahrenheit
 * for display, and provides an interactive click-to-sample tool.
 *
 * Paste directly into the GEE Code Editor (code.earthengine.google.com).
 */

// ============================================================
// PART 1 — CONFIGURATION, ASSET LOADING, METADATA, VISUALIZATION
// ============================================================

var CONFIG = {
  assetFolder: 'projects/urban-heat-la/assets/ecostress_scenes',
  aoi: ee.Geometry.Rectangle([-118.85, 33.62, -117.58, 34.37]),
  zoom: 11,            // initial map zoom level
  legendMinF: 80,
  legendMaxF: 140,
  defaultOpacity: 0.7,
  pixelSize: 70,       // meters
  sampleBoxSize: 350,  // meters (5 x 5 pixels)
  displayTimeZone: 'America/Los_Angeles', // used to render acquisition time locally
  aboutText: 'This map displays ECOSTRESS Land Surface Temperature (LST) ' +
    'observations acquired by NASA\'s ECOsystem Spaceborne Thermal Radiometer ' +
    'Experiment on Space Station (ECOSTRESS). Data are stored at 70 m spatial ' +
    'resolution and displayed in degrees Fahrenheit. Temperatures represent the ' +
    'land surface—not air temperature—and may differ substantially from ambient ' +
    'air conditions. The displayed land surface temperatures were observed on ' +
    'July 23, 2026 over the Los Angeles region.'
};

// Turbo palette (standard 11-stop approximation used across EE apps).
var TURBO_PALETTE = [
  '30123b', '4145ab', '4675ed', '39a2fc', '1bcfd4',
  '24eca6', '61fc6c', 'a4fc3b', 'd1e834', 'f3c63a',
  'fe9b2d', 'f36315', 'd93806', 'a91301', '7a0403'
];

var visParams = {
  min: CONFIG.legendMinF,
  max: CONFIG.legendMaxF,
  palette: TURBO_PALETTE
};

var currentImageF = null; // ee.Image, Fahrenheit, set by loadAsset()

var currentImageK = null; // ee.Image, raw Kelvin, clipped to AOI, set by loadAsset()

/**
 * Parses the acquisition timestamp out of an asset's basename, per the
 * naming convention YYYYMMDDTHHMM_UTC_kelvin. Returns millis since epoch
 * (UTC), or null if the name doesn't match.
 *
 * This is necessary because the exported assets do not carry a
 * system:time_start property (Stage 1's ImageCollection.mosaic() does not
 * propagate it from the source scenes) — the filename is the only reliable
 * source of acquisition time for now.
 */
function parseAcquisitionMillis(assetId) {
  var basename = assetId.split('/').pop();
  var match = basename.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})_UTC_kelvin$/);
  if (!match) return null;
  return Date.UTC(
    parseInt(match[1], 10),        // year
    parseInt(match[2], 10) - 1,    // month (0-indexed)
    parseInt(match[3], 10),        // day
    parseInt(match[4], 10),        // hour
    parseInt(match[5], 10)         // minute
  );
}

/**
 * Lists the individual scene images inside the asset folder, along with
 * their acquisition time parsed from the filename. The folder itself is a
 * plain IndexedFolder (built by Export.image.toAsset per scene), not an
 * ImageCollection, so it must be enumerated via ee.data.listAssets()
 * rather than loaded with ee.ImageCollection().
 */
function listSceneAssets() {
  var listing = ee.data.listAssets(CONFIG.assetFolder, {});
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
 * Picks the most recent scene (by filename-derived timestamp) and returns
 * it as an ee.Image with system:time_start explicitly attached, so the
 * rest of the app (date display, sorting) can rely on that property as
 * the spec intends.
 */
function loadLatestKelvinImage() {
  var scenes = listSceneAssets();
  if (scenes.length === 0) {
    throw new Error('No ECOSTRESS scene assets found in ' + CONFIG.assetFolder);
  }

  scenes.sort(function (a, b) {
    var am = (a.millis === null) ? -Infinity : a.millis;
    var bm = (b.millis === null) ? -Infinity : b.millis;
    return bm - am; // descending — most recent first
  });

  var latest = scenes[0];
  var img = ee.Image(latest.id);
  if (latest.millis !== null) {
    img = img.set('system:time_start', latest.millis);
  }
  return img;
}

/**
 * Converts a single-band Kelvin image to Fahrenheit, preserving metadata.
 */
function kelvinToFahrenheit(img) {
  var f = img.subtract(273.15).multiply(9 / 5).add(32).rename('LST_F');
  // .set() returns a proper ee.Image (unlike copyProperties/ee.Element),
  // so .clip() chains cleanly, and it guarantees system:time_start survives.
  return f.set('system:time_start', img.get('system:time_start'));
}

/**
 * Loads the ECOSTRESS asset (most recent scene in the folder), clips to
 * the AOI, and converts to Fahrenheit for display. Also caches the clipped
 * raw-Kelvin image in currentImageK for the sampling tool.
 */
function loadAsset() {
  var kelvinImage = loadLatestKelvinImage();
  var kelvinClipped = kelvinImage.clip(CONFIG.aoi);
  var fImage = kelvinToFahrenheit(kelvinImage).clip(CONFIG.aoi);

  currentImageK = kelvinClipped;
  currentImageF = fImage;
  return fImage;
}

// ============================================================
// PART 2 — UI PANEL, LEGEND, CONTROLS, ABOUT
// ============================================================

// ---- Root panel (docked bottom-left; holds info, opacity, legend, about) ----
var panel = ui.Panel({
  style: {
    position: 'bottom-left',
    width: '300px',
    padding: '8px'
  }
});

/**
 * Builds the title + acquisition date/time block.
 * Date is read asynchronously from system:time_start on the loaded image.
 */
function createInfoPanel(image) {
  var titleLabel = ui.Label('ECOSTRESS Land Surface Temperature', {
    fontWeight: 'bold',
    fontSize: '16px',
    margin: '4px 0 8px 0'
  });

  var dateLabel = ui.Label('Acquisition: loading...', {
    fontSize: '12px',
    color: '555555',
    margin: '0 0 8px 0'
  });

  image.get('system:time_start').evaluate(function (millis) {
    dateLabel.setValue('Acquisition: ' + formatDate(millis));
  });

  var infoPanel = ui.Panel([titleLabel, dateLabel], ui.Panel.Layout.flow('vertical'));
  return infoPanel;
}

/**
 * Formats a millisecond timestamp into a human-readable local date/time
 * string, converted from the UTC-stored system:time_start into
 * CONFIG.displayTimeZone (America/Los_Angeles). Passing an IANA zone name
 * to ee.Date.format (rather than hardcoding a fixed UTC offset) lets
 * Earth Engine resolve daylight saving correctly, so the trailing 'z'
 * token renders as PDT or PST as appropriate for the given date.
 */
function formatDate(millis) {
  if (millis === null || millis === undefined) {
    return 'unknown (no timestamp on asset)';
  }
  var d = ee.Date(millis);
  var formatted = d.format('MMM d, YYYY  h:mm a z', CONFIG.displayTimeZone).getInfo();
  return formatted;
}

/**
 * Formats a temperature value (number) to a fixed-precision string with unit.
 */
function formatTemperature(value, unit) {
  if (value === null || value === undefined) return 'N/A';
  return value.toFixed(1) + '\u00B0' + unit;
}

/**
 * Builds the opacity slider, wired to the LST map layer.
 */
function createOpacitySlider(lstLayer) {
  var label = ui.Label('Layer Opacity', { fontSize: '12px', margin: '8px 0 2px 0' });
  var slider = ui.Slider({
    min: 0,
    max: 1,
    value: CONFIG.defaultOpacity,
    step: 0.05,
    style: { width: '260px' }
  });
  slider.onChange(function (value) {
    lstLayer.setOpacity(value);
  });
  return ui.Panel([label, slider], ui.Panel.Layout.flow('vertical'));
}

/**
 * Builds the Fahrenheit color legend (80–140°F, Turbo palette).
 */
function createLegend() {
  var legendPanel = ui.Panel({ style: { margin: '8px 0 4px 0' } });
  legendPanel.add(ui.Label('LST (\u00B0F)', { fontSize: '12px', fontWeight: 'bold' }));

  var gradientBar = ui.Thumbnail({
    image: ee.Image.pixelLonLat().select(0),
    params: {
      bbox: [0, 0, 1, 0.1],
      dimensions: '260x12',
      format: 'png',
      min: 0,
      max: 1,
      palette: TURBO_PALETTE
    },
    style: { margin: '4px 0 0 0', width: '260px', maxWidth: '260px' }
  });

  var midF = Math.round((CONFIG.legendMinF + CONFIG.legendMaxF) / 2);

  var labelsRow = ui.Panel({
    widgets: [
      ui.Label(String(CONFIG.legendMinF), { margin: '0px', fontSize: '10px' }),
      ui.Label(String(midF), { margin: '0px', fontSize: '10px', textAlign: 'center', stretch: 'horizontal' }),
      ui.Label(String(CONFIG.legendMaxF), { margin: '0px', fontSize: '10px', textAlign: 'right' })
    ],
    layout: ui.Panel.Layout.flow('horizontal'),
    style: { width: '260px', maxWidth: '260px' }
  });

  legendPanel.add(gradientBar);
  legendPanel.add(labelsRow);
  return legendPanel;
}

/**
 * The About content is a standalone panel (not nested inside the main
 * controls panel's vertical flow), so toggling it never resizes or shifts
 * the info/opacity/legend stack. It's docked to the same bottom-left
 * corner as the main panel, then pushed right via margin so it pops out
 * beside the main panel instead of growing downward.
 */
var aboutContent = ui.Panel({
  style: {
    position: 'bottom-left',
    margin: '0 0 20px 320px', // sits just right of the ~300px-wide main panel
    width: '280px',
    padding: '8px',
    backgroundColor: 'white',
    border: '1px solid dddddd',
    shown: false
  }
});
aboutContent.add(ui.Label('About This Map', { fontWeight: 'bold', fontSize: '13px' }));
aboutContent.add(ui.Label(CONFIG.aboutText, { fontSize: '11px', whiteSpace: 'wrap' }));
aboutContent.add(ui.Button({
  label: 'Close',
  onClick: function () { aboutContent.style().set('shown', false); },
  style: { margin: '6px 0 0 0' }
}));

/**
 * Builds just the About info icon (goes inside the main panel's flow);
 * it toggles the standalone aboutContent panel defined above.
 */
function createAboutButton() {
  return ui.Button({
    label: '\u24D8', // ⓘ small info icon
    onClick: function () {
      var shown = aboutContent.style().get('shown');
      aboutContent.style().set('shown', !shown);
    },
    style: { margin: '8px 4px 0 0', padding: '0px', fontSize: '16px' }
  });
}

// ============================================================
// PART 3 — SAMPLING TOOL, BOX DRAWING, TEMPERATURE DISPLAY
// ============================================================

var sampleBoxLayerName = 'Sample Box';

// ---- Top-center sampling card: header + live mean-LST readout ----
var sampleHeaderLabel = ui.Label(
  'Click the map to sample a 5\u00D75 pixel (350 m) box.',
  {
    fontSize: '12px',
    margin: '0 0 4px 0',
    textAlign: 'center',
    stretch: 'horizontal'
  }
);

var sampleValueLabel = ui.Label(
  '(no region selected)',
  {
    fontSize: '20px',
    fontWeight: 'normal',
    margin: '0px',
    textAlign: 'center',
    stretch: 'horizontal'
  }
);

var sampleTopPanel = ui.Panel({
  widgets: [sampleHeaderLabel, sampleValueLabel],
  style: {
    position: 'top-center',
    padding: '8px 14px',
    backgroundColor: 'white',
    border: '1px solid dddddd',
    textAlign: 'center'
  }
});

/**
 * Draws the 5x5 pixel (350 m) sample box at the given geometry: translucent
 * fill + solid white outline. This always runs — and is always called —
 * before any sampling computation starts, so the user sees exactly what
 * area is being sampled the instant they click, without waiting on the
 * (slower) reduceRegion() round trip.
 */
function drawSampleBox(box) {
  Map.layers().forEach(function (layer) {
    if (layer.getName() === sampleBoxLayerName) Map.layers().remove(layer);
  });
  var boxStyled = ee.FeatureCollection([ee.Feature(box)]).style({
    color: 'ffffff',       // solid white outline
    fillColor: 'ffffff59', // translucent white fill (~35% opacity)
    width: 2
  });
  Map.addLayer(boxStyled, {}, sampleBoxLayerName);
}

/**
 * Runs reduceRegion() over the sample box and updates the top-center
 * readout with the mean LST in °F. Called only after drawSampleBox()
 * has already placed the box on the map.
 */
function computeMeanLST(box, kelvinImage) {
  sampleValueLabel.style().set('fontWeight', 'bold');
  sampleValueLabel.setValue('Mean LST (selected area): Sampling...');

  var meanKelvin = kelvinImage.reduceRegion({
    reducer: ee.Reducer.mean(),
    geometry: box,
    scale: CONFIG.pixelSize,
    maxPixels: 1e6
  });

  meanKelvin.evaluate(function (result) {
    var bandName = kelvinImage.bandNames().get(0);
    bandName.evaluate(function (name) {
      var k = result[name];
      if (k === null || k === undefined) {
        sampleValueLabel.setValue('Mean LST (selected area): no data here.');
        return;
      }
      var c = k - 273.15;
      var f = c * 9 / 5 + 32;
      sampleValueLabel.setValue('Mean LST (selected area): ' + formatTemperature(f, 'F'));
    });
  });
}

/**
 * Wires the click handler: draws the sample box first (so the user sees
 * their selection immediately), then kicks off the mean-LST computation.
 */
function createSamplingTool(kelvinImage) {
  Map.onClick(function (coords) {
    var center = ee.Geometry.Point([coords.lon, coords.lat]);
    var half = CONFIG.sampleBoxSize / 2;
    var box = center.buffer(half).bounds();

    drawSampleBox(box);           // 1. show the selection instantly
    computeMeanLST(box, kelvinImage); // 2. then compute and report the mean
  });
}

// ============================================================
// APP INITIALIZATION
// ============================================================

function initApp() {
  Map.clear();
  Map.setOptions('HYBRID');
  Map.style().set('cursor', 'crosshair');

  // Part 1: load asset (Fahrenheit for display, Kelvin retained for sampling).
  var fImage = loadAsset();
  var kelvinImage = currentImageK; // clipped raw-Kelvin image, cached by loadAsset()

  var lstLayer = ui.Map.Layer(fImage, visParams, 'ECOSTRESS LST (\u00B0F)', true, CONFIG.defaultOpacity);
  Map.layers().add(lstLayer);

  // Part 2: panel assembly — info, opacity, legend, and about all together
  // in the one bottom-left panel.
  panel.add(createInfoPanel(fImage));
  panel.add(createOpacitySlider(lstLayer));
  panel.add(createLegend());
  panel.add(createAboutButton());

  // Part 3: sampling tool (click handler) + top-center readout card.
  createSamplingTool(kelvinImage);

  // The global Map singleton isn't itself addable to ui.root as a widget;
  // instead, dock each panel onto the Map (each panel's style already
  // sets its own corner/edge position). aboutContent is its own floating
  // panel so it pops out beside the main panel, not inside its flow.
  Map.add(panel);
  Map.add(sampleTopPanel);
  Map.add(aboutContent);

  Map.centerObject(CONFIG.aoi, CONFIG.zoom);
}

initApp();
