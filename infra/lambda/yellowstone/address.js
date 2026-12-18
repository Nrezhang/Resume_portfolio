// The Census Geocoder returns street-range positions for US addresses.
async function findAddress(input) {
  const address = typeof input === 'string' ? input.trim() : '';
  if (address.length < 4 || address.length > 180) {
    return { status: 400, body: { message: 'Enter a US street address, including the city and state.' } };
  }
  const url = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  const street = address.replace(/,?\s+(?:(?:unit|suite|apt\.?)\s*#?\s*|#)\w[\w-]*\b/i, '');
  url.search = new URLSearchParams({address: street, benchmark: 'Public_AR_Current', format: 'json'});
  try {
    const result = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!result.ok) throw new Error();
    const { result: { addressMatches } } = await result.json();
    const matches = addressMatches.filter(({matchedAddress, coordinates}) =>
      typeof matchedAddress === 'string' && matchedAddress.length && matchedAddress.length <= 180 &&
      Number.isFinite(coordinates?.x) && Math.abs(coordinates.x) <= 180 &&
      Number.isFinite(coordinates.y) && Math.abs(coordinates.y) <= 90
    ).slice(0, 6).map(({matchedAddress, coordinates}) => ({
      address: matchedAddress, latitude: coordinates.y, longitude: coordinates.x
    }));
    return { status: 200, body: { matches } };
  } catch {
    return { status: 503, body: { message: 'Address search is unavailable. Try again or choose the spot on the map.' } };
  }
}
module.exports = { findAddress };
