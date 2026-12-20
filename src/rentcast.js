// RentCast, with your own key: sale listings in an area and rent estimates for one
// address. Every successful request counts toward your RentCast plan, so the
// server keeps a monthly limit and caches rent estimates.

export class RentCastError extends Error {}

const TYPES = ['Single Family', 'Condo', 'Townhouse', 'Manufactured', 'Multi-Family', 'Apartment'];

export function rentcast({ key, base = 'https://api.rentcast.io/v1', fetch: doFetch = fetch }) {
  const get = async (path, params) => {
    if (!key) throw new RentCastError('Add your RentCast key first.');
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    let res;
    try {
      res = await doFetch(`${base.replace(/\/+$/, '')}${path}?${q}`, { headers: { Accept: 'application/json', 'X-Api-Key': key }, signal: AbortSignal.timeout(30e3) });
    } catch (e) { throw new RentCastError(`Couldn't reach RentCast: ${e.message}`); }
    const body = await res.json().catch(() => null);
    if (res.status === 401) throw new RentCastError('RentCast turned down the key. Check it in your RentCast account.');
    if (res.status === 429) throw new RentCastError('RentCast says you\'ve made too many requests. Try again later.');
    if (res.status === 404) return null;
    if (!res.ok) throw new RentCastError(`RentCast said: ${body?.message ?? `HTTP ${res.status}`}`);
    return body;
  };
  return {
    /** Active sale listings in a ZIP code or city, as Dealscope listings. */
    async saleListings({ zipCode, city, state, maxPrice, minBeds, propertyType, limit = 50 }) {
      if (!zipCode && !(city && state)) throw new RentCastError('Give a ZIP code, or a city and state.');
      if (zipCode && !/^\d{5}$/.test(zipCode)) throw new RentCastError('A ZIP code has five digits.');
      if (state && !/^[A-Z]{2}$/.test(state)) throw new RentCastError('Use the two-letter state code, like TX.');
      if (propertyType && !TYPES.includes(propertyType)) throw new RentCastError('Unknown property type.');
      const list = await get('/listings/sale', {
        zipCode, city: zipCode ? undefined : city, state: zipCode ? undefined : state, status: 'Active', propertyType,
        price: maxPrice ? `0:${Math.round(maxPrice)}` : undefined,
        bedrooms: minBeds ? `${minBeds}:100` : undefined,
        limit: Math.min(Math.max(Number(limit) || 50, 1), 500),
      });
      return (Array.isArray(list) ? list : []).filter((x) => x && x.price > 0).map((x) => ({
        id: `rc-${x.id ?? x.formattedAddress}`,
        address: x.formattedAddress ?? [x.addressLine1, x.city, x.state].filter(Boolean).join(', '),
        price: x.price,
        beds: x.bedrooms ?? null,
        baths: x.bathrooms ?? null,
        sqft: x.squareFootage ?? null,
        hoa: x.hoa?.fee ?? null,
        type: x.propertyType ?? '',
        daysOnMarket: x.daysOnMarket ?? null,
        listedDate: x.listedDate ?? null,
        source: 'rentcast',
        rentcastId: x.id ?? null,
      }));
    },
    /** A long-term rent estimate for one address. */
    async rentEstimate({ address, beds, baths, sqft, type }) {
      if (!address || address.length < 8) throw new RentCastError('A rent estimate needs the full address: street, city, state and ZIP.');
      const r = await get('/avm/rent/long-term', {
        address, bedrooms: beds ?? undefined, bathrooms: baths ?? undefined, squareFootage: sqft ?? undefined,
        propertyType: TYPES.includes(type) ? type : undefined, compCount: 10,
      });
      if (!r || !(r.rent > 0)) throw new RentCastError('RentCast had no rent estimate for that address.');
      return { rent: Math.round(r.rent), low: Math.round(r.rentRangeLow ?? r.rent), high: Math.round(r.rentRangeHigh ?? r.rent), comparables: (r.comparables ?? []).length };
    },
  };
}
