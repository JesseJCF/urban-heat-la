/**
 * ============================================================================
 * STAGE 1: ECOSTRESS Daily Scene Ingestion
 *
 * Purpose:
 *   - Query one day of ECOSTRESS L2T_LSTE imagery
 *   - Mosaic all tiles acquired that day
 *   - Preserve native Kelvin values
 *   - Display the mosaic for visual QC
 *   - Create an Export.image.toAsset() task
 *
 * Workflow:
 *   1. Change START_DATE / END_DATE.
 *   2. Press Run.
 *   3. Inspect the map.
 *   4. Check the metadata printed to the Console.
 *   5. If everything looks good, click Run in the Tasks tab.
 *
 * Assets are exported to:
 *
 * projects/urban-heat-la/assets/ecostress_scenes/
 *      YYYYMMDDTHHMM_UTC_kelvin
 * ============================================================================
 */

// ---------------------------------------------------------------------
// USER PARAMETERS
// ---------------------------------------------------------------------

var START_DATE = '2026-07-23';
var END_DATE   = '2026-07-24';

var AOI = ee.Geometry.Rectangle(
    [-118.85, 33.62, -117.58, 34.37]);

Map.centerObject(AOI, 9);

var EXPORT_PARENT =
    'projects/urban-heat-la/assets/ecostress_scenes/';

var WORKING_CRS = 'EPSG:32611';
var NATIVE_SCALE = 70;


// ---------------------------------------------------------------------
// DISPLAY SETTINGS
// ---------------------------------------------------------------------

var turboPalette = [
  '30123b','4145ab','4675ed','39a2fc','1bcfd4',
  '24eca6','61fc6c','a4fc3b','d1e834','f3c63a',
  'fe9b2d','f36315','d93806','a91401','7a0403'
];

var vis = {
  min: 300,
  max: 335,
  palette: turboPalette
};


// ---------------------------------------------------------------------
// LOAD COLLECTION
// ---------------------------------------------------------------------

var collection = ee.ImageCollection('NASA/ECOSTRESS/L2T_LSTE/V2')
    .filterDate(START_DATE, END_DATE)
    .filterBounds(AOI);

print('ECOSTRESS collection', collection);
print('Images found', collection.size());


// ---------------------------------------------------------------------
// MOSAIC
// ---------------------------------------------------------------------

var mosaic = collection
    .select('LST')
    .mosaic()
    .setDefaultProjection({
        crs: WORKING_CRS,
        scale: NATIVE_SCALE
    })
    .clip(AOI)
    .rename('LST_Kelvin');


// ---------------------------------------------------------------------
// QC DISPLAY
// ---------------------------------------------------------------------

Map.addLayer(
    mosaic,
    vis,
    'ECOSTRESS LST (Kelvin)',
    true,
    0.7
);


// ---------------------------------------------------------------------
// LEGEND
// ---------------------------------------------------------------------

var legend = ui.Panel({
    style:{
        position:'bottom-left',
        padding:'8px 12px'
    }
});

legend.add(ui.Label('LST (Kelvin)',{
    fontWeight:'bold',
    fontSize:'14px'
}));

legend.add(ui.Thumbnail({
    image: ee.Image.pixelLonLat().select('longitude'),
    params:{
        bbox:[0,0,1,0.1],
        dimensions:'200x12',
        min:0,
        max:1,
        palette:turboPalette
    },
    style:{
        stretch:'horizontal',
        maxHeight:'12px'
    }
}));

legend.add(ui.Panel([
    ui.Label('300 K'),
    ui.Label('317 K',{
        stretch:'horizontal',
        textAlign:'center'
    }),
    ui.Label('335 K')
],ui.Panel.Layout.flow('horizontal')));

Map.add(legend);


// ---------------------------------------------------------------------
// QC METADATA
// ---------------------------------------------------------------------

var first = ee.Image(collection.sort('system:time_start').first());

print(
    'Acquisition UTC',
    ee.Date(first.get('system:time_start'))
);

print(
    'Projection',
    mosaic.projection()
);

print(
    'Pixel size (m)',
    mosaic.projection().nominalScale()
);

var stats = mosaic.reduceRegion({
    reducer: ee.Reducer.minMax(),
    geometry: AOI,
    scale: NATIVE_SCALE,
    maxPixels: 1e9
});

print('AOI temperature range (Kelvin)', stats);


// ---------------------------------------------------------------------
// BUILD EXPORT NAME FROM METADATA
// ---------------------------------------------------------------------

var acquisitionUTC = ee.Date(
    first.get('system:time_start'));

var assetName = acquisitionUTC.format(
    "YYYYMMdd'T'HHmm'_UTC_kelvin'"
);


// ---------------------------------------------------------------------
// CREATE EXPORT TASK
// ---------------------------------------------------------------------

assetName.evaluate(function(name){

    print('Export asset name', name);

    Export.image.toAsset({

        image: mosaic,

        description: name,

        assetId: EXPORT_PARENT + name,

        region: AOI,

        crs: WORKING_CRS,

        scale: NATIVE_SCALE,

        maxPixels: 1e9

    });

});
