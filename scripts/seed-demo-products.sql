-- Local demo/test listings for producer "fares food" (b6f23e3e-b550-4960-92f4-8af872b9c653).
-- Clearly marked as demo data. Run with:
--   npx wrangler d1 execute DB --local --file=scripts/seed-demo-products.sql

INSERT OR REPLACE INTO products (
  id, producer_user_id, category_id, product_type,
  name_ar, name_fr, name_en,
  description_ar, description_fr, description_en,
  producer_price, unit, min_qty, max_capacity_per_day, prep_time_minutes,
  storage_notes, shelf_life_notes, image_url, is_available, status,
  created_at, updated_at
) VALUES
(
  'demo-mahajeb',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-bread',
  'ready_to_eat',
  'محاجب تقليدية (تجريبي)',
  'Mahajeb maison (démo)',
  'Homemade Mahajeb (demo)',
  'محاجب مورقة ومقرمشة محشوة بالبصل والطماطم والفلفل. بيانات تجريبية.',
  'Galettes feuilletées farcies à la sauce tomate, oignons et piment. Données de démo.',
  'Golden flaky Algerian stuffed flatbread with spiced tomato-onion-pepper filling. Demo listing.',
  100, 'piece', 2, 60, 30,
  'Keep warm; reheat on pan', 'Best same day', '/images/mahajeb.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
),
(
  'demo-khfaf',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-bread',
  'ready_to_eat',
  'خفاف / سفنج جزائري (تجريبي)',
  'Khfaf / Sfenj (démo)',
  'Algerian Khfaf / Sfenj (demo)',
  'خفاف هشة ومقرمشة محضّرة يومياً، مثالية مع الشاي بالنعناع. بيانات تجريبية.',
  'Beignets algériens légers et aériens préparés chaque matin. Données de démo.',
  'Light, airy golden fried Algerian dough fritters, perfect with mint tea. Demo listing.',
  50, 'piece', 4, 80, 25,
  'Dry room temperature', 'Best within 24 hours', '/images/khfaf.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
),
(
  'demo-bourek',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-dishes',
  'ready_to_eat',
  'بوراك باللحم المفروم (تجريبي)',
  'Bourek à la viande (démo)',
  'Crispy Beef Bourek (demo)',
  'بوراك مقرمش محشو باللحم المفروم المتبّل والبقدونس. بيانات تجريبية.',
  'Cigares de brik croustillants farcis à la viande hachée épicée et persil. Données de démo.',
  'Crispy golden filo rolls filled with spiced minced beef and fresh parsley. Demo listing.',
  120, 'piece', 3, 50, 35,
  'Keep warm before serving', 'Best same day', '/images/bourek.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
),
(
  'demo-rechta',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-couscous',
  'ingredient',
  'رشتة مصنوعة يدوياً (تجريبي)',
  'Rechta faite main (démo)',
  'Handmade Rechta (demo)',
  'رشتة رفيعة مصنوعة يدوياً للمنازل والمطاعم. بيانات تجريبية.',
  'Pâtes fines algériennes faites à la main, idéales pour restaurants. Données de démo.',
  'Delicate handmade Algerian flat noodles for homes, restaurants, and cafés. Demo listing.',
  380, 'kg', 1, 30, 90,
  'Cool dry place or refrigerate', '3 days chilled', '/images/rechta.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
),
(
  'demo-couscous',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-couscous',
  'ingredient',
  'كسكس مفتول يدوياً (تجريبي)',
  'Couscous roulé main (démo)',
  'Hand-rolled Couscous (demo)',
  'كسكس جزائري أصيل مفتول باليد بعناية. بيانات تجريبية.',
  'Couscous traditionnel roulé à la main en petites séries. Données de démo.',
  'Traditional Algerian hand-rolled semolina couscous for regular supply. Demo listing.',
  320, 'kg', 1, 40, 120,
  'Airtight dry container', 'Up to 30 days dry', '/images/couscous.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
),
(
  'demo-makroud',
  'b6f23e3e-b550-4960-92f4-8af872b9c653',
  'cat-pastries',
  'ready_to_eat',
  'مقروط بالتمر والعسل (تجريبي)',
  'Makroud aux dattes et miel (démo)',
  'Honey & Date Makroud (demo)',
  'مقروط تقليدي محشو بالغرس ومغطى بالعسل والسمسم. بيانات تجريبية.',
  'Pâtisserie traditionnelle à la semoule et pâte de dattes, glacée au miel. Données de démo.',
  'Diamond-shaped semolina pastries filled with date paste and glazed with honey. Demo listing.',
  900, 'kg', 1, 20, 60,
  'Sealed box at room temperature', '7 days', '/images/makroud.jpg', 1, 'approved',
  strftime('%s','now') * 1000, strftime('%s','now') * 1000
);
