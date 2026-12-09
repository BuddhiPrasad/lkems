-- Reference data: full kyu belt list, dan levels and WKF strike values.
-- Colours are defaults; a super admin can edit them in the belts table.

insert into public.belts (id, name, kyu, color_hex, sort_order) values
  (1,  'White',          10, '#F5F5F5', 1),
  (2,  'Yellow',          9, '#FACC15', 2),
  (3,  'Orange',          8, '#F97316', 3),
  (4,  'Green',           7, '#16A34A', 4),
  (5,  'Blue',            6, '#2563EB', 5),
  (6,  'Purple',          5, '#7C3AED', 6),
  (7,  'Brown (4th Kyu)', 4, '#8B5A2B', 7),
  (8,  'Brown (3rd Kyu)', 3, '#7A4A22', 8),
  (9,  'Brown (2nd Kyu)', 2, '#6B3E1C', 9),
  (10, 'Brown (1st Kyu)', 1, '#5C3317', 10),
  (11, 'Black',        null, '#111111', 11);

insert into public.dan_levels (id, name, japanese_name) values
  (1, '1st Dan', 'Shodan'),
  (2, '2nd Dan', 'Nidan'),
  (3, '3rd Dan', 'Sandan'),
  (4, '4th Dan', 'Yondan'),
  (5, '5th Dan', 'Godan'),
  (6, '6th Dan', 'Rokudan'),
  (7, '7th Dan', 'Nanadan'),
  (8, '8th Dan', 'Hachidan'),
  (9, '9th Dan', 'Kudan'),
  (10, '10th Dan', 'Judan');

-- Yuko = 1, Waza-ari = 2, Ippon = 3
insert into public.strike_types (id, name, marks) values
  (1,  'Jodan Gyaku-zuki',    1),
  (2,  'Jodan Kizami-zuki',   1),
  (3,  'Chudan Gyaku-zuki',   1),
  (4,  'Chudan Kizami-zuki',  1),
  (5,  'Uchi',                1),
  (6,  'Chudan Mawashi-geri', 2),
  (7,  'Chudan Yoko-geri',    2),
  (8,  'Chudan Ura-mawashi',  2),
  (9,  'Jodan Mawashi-geri',  3),
  (10, 'Jodan Ura-mawashi',   3),
  (11, 'Jodan Ushiro-mawashi',3),
  (12, 'Fallen opponent',     3);
