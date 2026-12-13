-- ============================================================================
-- Strecken-Ausbau: alle größeren deutschen Flughäfen (Recherche 10.12.2026,
-- jeder Festpreis und jede Telefonnummer von einem zweiten Agenten gegen-
-- geprüft; Quellen und Begründungen in docs/routes.md).
-- Festpreise liegen am OBEREN Rand realer Taxipreise (4 Personen, einfache
-- Fahrt), damit der Initiator nie draufzahlt — aber nicht so hoch, dass er
-- an der Fahrt verdient (BlaBlaCar-Prinzip: reine Kostenteilung).
-- Idempotent: kann mehrfach laufen und aktualisiert bestehende Zeilen.
-- ============================================================================

-- Hub-Stadt explizit verknüpfen (für die Zentralen-Empfehlung zweiter Wahl)
ALTER TABLE public.hubs ADD COLUMN IF NOT EXISTS city_id uuid REFERENCES public.cities(id);

-- Telefonnummern einheitlich als E.164 ohne Leerzeichen, dann eindeutig je Stadt
UPDATE public.taxi_companies SET phone = regexp_replace(phone, '[^+0-9]', '', 'g');
CREATE UNIQUE INDEX IF NOT EXISTS taxi_companies_city_phone_key ON public.taxi_companies (city_id, phone);

-- Nicht belegbare Nummer aus dem ersten Seed deaktivieren
UPDATE public.taxi_companies SET active = false WHERE phone = '+4943177070';

INSERT INTO public.hubs (code, name, city_name) VALUES
  ('HAM', 'Hamburg Airport', 'Hamburg'),
  ('BER', 'Flughafen BER', 'Berlin'),
  ('MUC', 'Flughafen München', 'München'),
  ('FRA', 'Flughafen Frankfurt', 'Frankfurt am Main'),
  ('DUS', 'Flughafen Düsseldorf', 'Düsseldorf'),
  ('CGN', 'Flughafen Köln/Bonn', 'Köln'),
  ('STR', 'Flughafen Stuttgart', 'Stuttgart'),
  ('HAJ', 'Flughafen Hannover', 'Hannover'),
  ('NUE', 'Flughafen Nürnberg', 'Nürnberg'),
  ('LEJ', 'Flughafen Leipzig/Halle', 'Leipzig'),
  ('BRE', 'Flughafen Bremen', 'Bremen'),
  ('DTM', 'Flughafen Dortmund', 'Dortmund'),
  ('DRS', 'Flughafen Dresden', 'Dresden')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, city_name = EXCLUDED.city_name, active = true;

INSERT INTO public.cities (slug, name) VALUES
  ('augsburg', 'Augsburg'),
  ('berlin', 'Berlin'),
  ('bonn', 'Bonn'),
  ('bremen', 'Bremen'),
  ('darmstadt', 'Darmstadt'),
  ('dortmund', 'Dortmund'),
  ('dresden', 'Dresden'),
  ('duesseldorf', 'Düsseldorf'),
  ('duisburg', 'Duisburg'),
  ('erlangen', 'Erlangen'),
  ('essen', 'Essen'),
  ('frankfurt', 'Frankfurt am Main'),
  ('halle-saale', 'Halle (Saale)'),
  ('hamburg', 'Hamburg'),
  ('hannover', 'Hannover'),
  ('kiel', 'Kiel'),
  ('koeln', 'Köln'),
  ('landshut', 'Landshut'),
  ('leipzig', 'Leipzig'),
  ('luebeck', 'Lübeck'),
  ('mainz', 'Mainz'),
  ('muenchen', 'München'),
  ('nuernberg', 'Nürnberg'),
  ('oldenburg', 'Oldenburg'),
  ('potsdam', 'Potsdam'),
  ('stuttgart', 'Stuttgart'),
  ('tuebingen', 'Tübingen'),
  ('wiesbaden', 'Wiesbaden')
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, active = true;

UPDATE public.hubs h SET city_id = c.id FROM (VALUES
  ('HAM', 'hamburg'),
  ('BER', 'berlin'),
  ('MUC', 'muenchen'),
  ('FRA', 'frankfurt'),
  ('DUS', 'duesseldorf'),
  ('CGN', 'koeln'),
  ('STR', 'stuttgart'),
  ('HAJ', 'hannover'),
  ('NUE', 'nuernberg'),
  ('LEJ', 'leipzig'),
  ('BRE', 'bremen'),
  ('DTM', 'dortmund'),
  ('DRS', 'dresden')
) AS m(code, slug) JOIN public.cities c ON c.slug = m.slug WHERE h.code = m.code;

INSERT INTO public.routes (hub_id, city_id, fixed_price_cents, duration_min, distance_km)
SELECT h.id, c.id, r.price, r.duration, r.distance
FROM (VALUES
  ('HAM', 'hamburg', 4500, 25, 12),
  ('HAM', 'kiel', 17000, 70, 93),
  ('HAM', 'luebeck', 18000, 65, 74),
  ('BER', 'berlin', 8000, 35, 27),
  ('BER', 'potsdam', 11000, 45, 45),
  ('MUC', 'muenchen', 11000, 40, 38),
  ('MUC', 'augsburg', 22000, 65, 87),
  ('MUC', 'landshut', 11000, 35, 42),
  ('FRA', 'frankfurt', 5000, 20, 13),
  ('FRA', 'mainz', 8500, 30, 32),
  ('FRA', 'wiesbaden', 8000, 25, 29),
  ('FRA', 'darmstadt', 8000, 25, 29),
  ('DUS', 'duesseldorf', 4000, 20, 10),
  ('DUS', 'essen', 9000, 30, 30),
  ('DUS', 'duisburg', 8000, 25, 24),
  ('CGN', 'koeln', 6500, 20, 16),
  ('CGN', 'bonn', 9000, 25, 25),
  ('STR', 'stuttgart', 5500, 25, 17),
  ('STR', 'tuebingen', 10000, 35, 32),
  ('HAJ', 'hannover', 5000, 22, 13),
  ('NUE', 'nuernberg', 3500, 15, 7),
  ('NUE', 'erlangen', 5500, 25, 17),
  ('LEJ', 'leipzig', 7000, 25, 21),
  ('LEJ', 'halle-saale', 8000, 25, 25),
  ('BRE', 'bremen', 2500, 15, 5),
  ('BRE', 'oldenburg', 15000, 45, 49),
  ('DTM', 'dortmund', 4000, 22, 13),
  ('DRS', 'dresden', 5000, 25, 13)
) AS r(hub_code, city_slug, price, duration, distance)
JOIN public.hubs h ON h.code = r.hub_code
JOIN public.cities c ON c.slug = r.city_slug
ON CONFLICT (hub_id, city_id) DO UPDATE SET
  fixed_price_cents = EXCLUDED.fixed_price_cents,
  duration_min = EXCLUDED.duration_min,
  distance_km = EXCLUDED.distance_km,
  active = true;

INSERT INTO public.taxi_companies (city_id, name, phone, description)
SELECT c.id, t.name, t.phone, t.description
FROM (VALUES
  ('hamburg', 'Hansa-Taxi', '+4940211211', 'Eine der größten Hamburger Taxizentralen mit eigenem Flughafen-Abholservice, bestellbar rund um die Uhr per Telefon und App.'),
  ('hamburg', 'Taxi Hamburg', '+4940666666', 'Große Hamburger Taxizentrale mit stadtweiter Bestellnummer 66 66 66, telefonisch rund um die Uhr erreichbar.'),
  ('kiel', 'Taxi Kiel – Kieler Funk-Taxi-Zentrale eG', '+49431680101', 'Genossenschaftliche Taxizentrale für Kiel und Umgebung (Am Kiel-Kanal 11), Vorbestellung per Telefon.'),
  ('luebeck', 'Lübecker Funktaxen (Mini Taxi GmbH & Co. KG)', '+4945181122', 'Zentrale Taxivermittlung für Lübeck und Umgebung (Schützenstraße 20), Bestellung und Vorbestellung per Telefon.'),
  ('luebeck', 'City Taxi Lübeck', '+4945144244', 'Zweite große Lübecker Taxizentrale, telefonisch erreichbar, auch für Fahrten nach Hamburg.'),
  ('berlin', 'Taxi Berlin', '+4930202020', 'Größte Taxizentrale Berlins (Verbund von TaxiFunk, Quality Taxi, Würfelfunk und City Funk mit über 5.000 Taxis), 24/7 erreichbar und nimmt Vorbestellungen per Telefon und App an.'),
  ('berlin', 'Taxi Funk Berlin', '+4930443322', 'Eine der großen Berliner Funkzentralen, auf der offiziellen Taxi-Liste des Landes Berlin, nimmt Vorbestellungen an.'),
  ('potsdam', 'Taxi-Genossenschaft Potsdam e.G.', '+49331292929', 'Größte Taxizentrale Potsdams, Bestellungen rund um die Uhr, bietet ausdrücklich Flughafentransfers an.'),
  ('muenchen', 'Taxi-München eG', '+498921610', 'Größte Taxizentrale Münchens, rund um die Uhr erreichbar, Bestellung auch per WhatsApp und App.'),
  ('muenchen', 'IsarFunk Taxizentrale GmbH & Co. KG', '+4989450540', 'Zweite große Münchner Taxizentrale, laut Stadt München in der Regel rund um die Uhr besetzt.'),
  ('augsburg', 'Taxi Augsburg eG', '+4982135025', 'Zentrale Taxigenossenschaft Augsburgs, nimmt Vorbestellungen an und bietet Flughafen-Shuttle an.'),
  ('landshut', 'Taxi-Zentrale Landshut eG', '+4987122011', 'Taxizentrale der Stadt Landshut (Isargestade), übernimmt Funkvermittlung und Vorbestellungen.'),
  ('frankfurt', 'Taxi Frankfurt eG', '+4969230001', 'Größte Taxizentrale Frankfurts mit über 1.400 angeschlossenen Fahrzeugen, rund um die Uhr erreichbar, mit Festpreisen auch für Vorbestellungen.'),
  ('frankfurt', 'Main Taxi Frankfurt', '+4969733030', 'Frankfurter Taxizentrale seit 2004, 24/7 erreichbar, nimmt Vorbestellungen an und veröffentlicht Festpreise für Flughafenfahrten.'),
  ('mainz', 'Allgemeine Funktaxizentrale Mainz eG (TAXI 910 910)', '+496131910910', 'Zentrale, über die die meisten Mainzer Taxiunternehmen vermittelt werden, 24/7 erreichbar, mit veröffentlichten Festpreisen zum Flughafen Frankfurt.'),
  ('wiesbaden', 'Wiesbadener Taxizentrale eG (Taxi Wiesbaden)', '+49611333333', 'Größte Taxizentrale Wiesbadens mit rund 130 Fahrzeugen, 24/7-Callcenter und Festpreisen zum Flughafen Frankfurt.'),
  ('darmstadt', 'Taxi Zentrale Darmstadt eG', '+49615119410', 'Zentrale Taxivermittlung Darmstadts, 24 Stunden an 365 Tagen erreichbar, Vorbestellungen für Flughafentransfers jederzeit möglich.'),
  ('duesseldorf', 'Taxi Düsseldorf eG', '+4921133333', 'Große Taxigenossenschaft der Stadt, rund um die Uhr erreichbar, nimmt Vorbestellungen und Flughafenfahrten an.'),
  ('duesseldorf', 'Rhein-Taxi', '+49211212121', 'Große Düsseldorfer Taxizentrale, an 365 Tagen rund um die Uhr besetzt, Bestellung per Telefon oder App, auch Festpreisfahrten.'),
  ('essen', 'Taxi Essen eG', '+4920186655', 'Größte Taxizentrale Essens, vermittelt rund um die Uhr und bietet Flughafentransfers mit vereinbartem Festpreis an.'),
  ('essen', 'Taxi Süd GmbH', '+49201269040', 'Essener Taxiunternehmen in Bergerhausen mit Flughafentransfers und Vorbestellungen.'),
  ('duisburg', 'Taxi Duisburg eG (Taxi-Funktaxi-Zentrale eG)', '+49203333333', 'Zentrale Taxivermittlung Duisburgs, rund um die Uhr erreichbar, mit Online-Vorbestellung und Festpreis-Garantie für Flughafenfahrten.'),
  ('koeln', 'Taxi Ruf Köln eG', '+492212882', 'Größte Taxizentrale Kölns, eine Genossenschaft mit rund 1.100 Taxis, rund um die Uhr erreichbar und auch über die taxi.eu-App buchbar.'),
  ('koeln', 'TAXI 17 (KTV Kölner Taxi Vermittlung GmbH & Co. KG)', '+49221170000', 'Zweite große Kölner Taxivermittlung, die Vorbestellungen und Flughafentransfers jederzeit annimmt.'),
  ('bonn', 'Taxi Bonn eG – Die Zentrale', '+49228555555', 'Zentrale Taxizentrale der Stadt Bonn mit rund 320 angeschlossenen Taxis, rund um die Uhr erreichbar, holt auf Wunsch auch außerhalb Bonns ab, etwa am Flughafen.'),
  ('stuttgart', 'Taxi-Auto-Zentrale Stuttgart eG', '+497115510000', 'Größte Taxizentrale Stuttgarts mit eigenem Schalter am Flughafen (Terminal 1), Vorbestellung rund um die Uhr per Telefon und App.'),
  ('tuebingen', 'Taxizentrale Tübingen GbR', '+497071920555', 'Zentrale Taxivermittlung für Tübingen mit Sitz in der Wilhelmstraße, nimmt Vorbestellungen auch für Flughafenfahrten an.'),
  ('tuebingen', 'Taxi Express Tübingen', '+497071148307', 'Tübinger Taxiunternehmen mit Flughafen-Shuttleservice, laut Verzeichnis rund um die Uhr erreichbar.'),
  ('hannover', 'Hallo Taxi 3811', '+495113811', 'Größte Taxivermittlung in Hannover (Hallo Taxi 3811 GmbH, Isernhagener Str. 20). Nimmt rund um die Uhr Bestellungen per Telefon an, außerdem per App und WhatsApp.'),
  ('nuernberg', 'Taxi-Zentrale Nürnberg eG', '+4991119410', 'Genossenschaftliche Taxizentrale der Nürnberger Taxiunternehmen, 24/7 erreichbar, nimmt Flughafen-Vorbestellungen per Telefon und App an.'),
  ('erlangen', 'Taxi-Zentrale Erlangen (Taxi Erlangen eG)', '+49913119410', 'Genossenschaftliche Taxizentrale, zu der die meisten Erlanger Taxis gehören. Vorbestellung mit Datum und Uhrzeit per Telefon, online oder WhatsApp, auch für Flughafenfahrten nach NUE.'),
  ('leipzig', '4884 Ihr Funktaxi Leipzig (Funktaxenzentrale, TAXI ONE GmbH)', '+493414884', 'Älteste und größte Funktaxizentrale Leipzigs, rund um die Uhr erreichbar, mit Vorbestellung und Flughafentransfer.'),
  ('halle-saale', 'TAXI & MIETWAGEN Genossenschaft Halle/S. eG (taxi-halle.de)', '+49345525252', 'Zentrale Taxivermittlung in Halle, rund um die Uhr erreichbar, mit Flughafentransfer nach Leipzig/Halle.'),
  ('halle-saale', 'Taxi Banse GmbH', '+493455601982', 'Etabliertes Taxiunternehmen in Halle (Sonneberger Str.), das auch Flughafentransfers anbietet.'),
  ('bremen', 'Taxi-Ruf Bremen', '+4942114014', 'Größte Taxizentrale Bremens mit über 410 Taxis, rund um die Uhr erreichbar, Vorbestellungen und Flughafenzubringer möglich, auch per WhatsApp (0170 3398423) und Taxi-Deutschland-App.'),
  ('oldenburg', 'ACHT-ELF-ELF Das Taxi GmbH', '+4944181111', 'Große Oldenburger Taxizentrale mit 24/7-Betrieb, die Vorbestellungen annimmt und mit dem Luftibus einen eigenen Flughafentransfer zum Flughafen Bremen anbietet (Luftibus-Buchung 0441 81114).'),
  ('oldenburg', '24024 Oldenburger Taxizentrale', '+4944124024', 'Oldenburger Taxizentrale, in der laut eigener Website die früheren Mitglieder des Taxiring Oldenburg aufgegangen sind, 24 Stunden an 365 Tagen erreichbar, mit Flughafentransfer nach Bremen.'),
  ('dortmund', 'Taxi Dortmund eG', '+49231144444', 'Mit rund 440 angeschlossenen Taxis die mit Abstand größte Taxizentrale Dortmunds; Fahrten lassen sich telefonisch, per WhatsApp, online mit Wunschzeit und per App vorbestellen.'),
  ('dresden', 'Taxi Dresden (Dresdner Taxigenossenschaft eG)', '+49351211211', 'Größte Taxizentrale Dresdens, telefonisch rund um die Uhr erreichbar, Vorbestellungen jederzeit per Telefon, App oder WhatsApp möglich.')
) AS t(city_slug, name, phone, description)
JOIN public.cities c ON c.slug = t.city_slug
ON CONFLICT (city_id, phone) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description, active = true;

-- Empfehlungen: Zentralen der Stadtseite zuerst (das „Kieler Prinzip“:
-- Taxi aus der Zubringerstadt ist meist günstiger), Zentralen der Hub-Stadt
-- als zweite Wahl bei Zubringer-Strecken.
INSERT INTO public.route_taxi_companies (route_id, taxi_company_id, priority)
SELECT r.id, t.id, 1
FROM public.routes r
JOIN public.taxi_companies t ON t.city_id = r.city_id AND t.active
ON CONFLICT (route_id, taxi_company_id) DO UPDATE SET priority = 1;

INSERT INTO public.route_taxi_companies (route_id, taxi_company_id, priority)
SELECT r.id, t.id, 2
FROM public.routes r
JOIN public.hubs h ON h.id = r.hub_id
JOIN public.taxi_companies t ON t.city_id = h.city_id AND t.active
WHERE h.city_id IS DISTINCT FROM r.city_id
ON CONFLICT (route_id, taxi_company_id) DO NOTHING;

DELETE FROM public.route_taxi_companies rtc
USING public.taxi_companies t
WHERE t.id = rtc.taxi_company_id AND NOT t.active;
