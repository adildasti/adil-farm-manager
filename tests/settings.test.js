const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

test('farm setup accepts valid zero latitude and longitude coordinates', () => {
  const { hasCoordinates } = load('settings.js', ['hasCoordinates']);
  assert.equal(hasCoordinates({latitude:0,longitude:0}),true);
  assert.equal(hasCoordinates({latitude:null,longitude:0}),false);
  assert.equal(hasCoordinates({latitude:91,longitude:0}),false);
  assert.equal(hasCoordinates({latitude:0,longitude:-181}),false);
});

test('saving farm identity respects the selected market country independently of agronomy region', () => {
  const values = {
    'st-farmname':{value:'Test farm'},
    'st-subtitle':{value:''},
    'st-ownername':{value:'Owner'},
    'st-season':{value:''},
    'st-currency':{value:'PKR'},
    'st-agronomy-region':{value:'PK-PB-SP'},
    'st-market-country':{value:'India'},
    'st-market-region':{value:'Punjab'},
  };
  let saved;
  const settings = load('settings.js',['saveIdentity'],{globals:{
    document:{getElementById:id=>values[id] || null},
    regionChoices:()=>[{id:'PK-PB-SP',country:'PK'}],
    countryNameForCode:()=> 'Pakistan',
    setAll:value=>{saved=value;},
    toast(){}, S:{}, afmDefaultSeason:()=> 'Kharif', applyToDOM(){}, renderSettingsPage(){},
  }});
  settings.saveIdentity();
  assert.equal(saved.marketCountry,'India');
  assert.equal(saved.marketRegion,'Punjab');
  assert.equal(saved.knowledgeRegionId,'PK-PB-SP');
});
