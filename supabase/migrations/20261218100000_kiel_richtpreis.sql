-- ============================================================================
-- Richtpreis Flughafen Hamburg -> Kiel: 210 EUR -> 170 EUR (Owner-Entscheidung
-- 18.12.2026). Seit der demokratischen Abrechnung (20261217100000) werden
-- Mehrkosten ueber dem Puffer auf alle Plaetze verteilt; der Richtpreis darf
-- deshalb naeher an den vorbestellten Kieler Anbietern liegen. Die Spanne
-- (fare_low/high_from_hub_cents, 159-230 EUR) bleibt unveraendert.
-- Bereits angelegte Fahrten behalten ihren eingefrorenen Richtpreis.
-- Nur wirksam, solange der Wert noch der Seed-Wert ist (wiederholbar,
-- Aenderungen von Hand bleiben).
-- ============================================================================
UPDATE public.routes r
   SET richtpreis_from_hub_cents = 17000
  FROM public.hubs h, public.cities c
 WHERE h.id = r.hub_id
   AND c.id = r.city_id
   AND h.code = 'HAM'
   AND c.slug = 'kiel'
   AND r.richtpreis_from_hub_cents = 21000;
