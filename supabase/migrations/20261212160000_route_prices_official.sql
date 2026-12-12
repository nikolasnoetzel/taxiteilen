-- Route prices aligned with official / published taxi fares (research 12.12.2026,
-- method and sources in docs/routes.md). Prices only ever went down: the person who
-- books the taxi (Initiator) must never make a profit. Bremen uses the airport's
-- published figure (18 €), which is below the legal minimum fare for that trip.
-- Distances/durations re-measured where they were off. Existing rides keep the seat
-- price frozen at creation.
UPDATE public.routes r
SET fixed_price_cents = v.price_cents,
    distance_km = COALESCE(v.km, r.distance_km),
    duration_min = COALESCE(v.minutes, r.duration_min)
FROM (VALUES
    ('MUC', 'muenchen', 9600, NULL::int, NULL::int),
    ('MUC', 'landshut', 8500, 40::int, NULL::int),
    ('MUC', 'augsburg', 18000, 89::int, NULL::int),
    ('NUE', 'erlangen', 4500, NULL::int, NULL::int),
    ('NUE', 'nuernberg', 2500, 8::int, NULL::int),
    ('FRA', 'frankfurt', 3500, NULL::int, NULL::int),
    ('FRA', 'darmstadt', 6500, NULL::int, NULL::int),
    ('FRA', 'mainz', 6000, NULL::int, NULL::int),
    ('FRA', 'wiesbaden', 5000, NULL::int, NULL::int),
    ('STR', 'stuttgart', 4000, 14::int, 20::int),
    ('STR', 'tuebingen', 9000, NULL::int, 30::int),
    ('CGN', 'koeln', 5000, NULL::int, NULL::int),
    ('CGN', 'bonn', 6500, NULL::int, NULL::int),
    ('DTM', 'dortmund', 3500, NULL::int, NULL::int),
    ('DUS', 'duesseldorf', 3000, NULL::int, NULL::int),
    ('DUS', 'duisburg', 6000, NULL::int, NULL::int),
    ('DUS', 'essen', 8000, NULL::int, NULL::int),
    ('BRE', 'bremen', 1800, NULL::int, NULL::int),
    ('BRE', 'oldenburg', 12000, NULL::int, NULL::int),
    ('HAJ', 'hannover', 4000, NULL::int, 25::int),
    ('HAM', 'hamburg', 3500, 11::int, NULL::int),
    ('HAM', 'kiel', 15000, NULL::int, NULL::int),
    ('HAM', 'luebeck', 15000, 70::int, NULL::int),
    ('BER', 'berlin', 5500, NULL::int, NULL::int),
    ('BER', 'potsdam', 9500, NULL::int, NULL::int),
    ('DRS', 'dresden', 4800, NULL::int, NULL::int),
    ('LEJ', 'halle-saale', 6000, NULL::int, NULL::int),
    ('LEJ', 'leipzig', 4500, 20::int, NULL::int)
) AS v(hub_code, city_slug, price_cents, km, minutes),
  public.hubs h, public.cities c
WHERE r.hub_id = h.id AND r.city_id = c.id
  AND h.code = v.hub_code AND c.slug = v.city_slug;
