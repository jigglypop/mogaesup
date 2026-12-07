-- Cats and birds beside the dogs (src/pets.rs). They are drawn and modelled on a developer's machine (scripts/pets:
-- designs.py, views.py, models.py), not in the character studio, so `source_ref` names the roster entry instead of a
-- studio animal. A cat is a quadruped with the dogs' clips. A bird's model has a skeleton and no clips (the page moves
-- its joints itself) and stands lower than a dog.
--
-- What animal a breed is goes in `animal`: a dog, a cat or a bird, as src/pets.rs lets in. `species` was made with a
-- check that lets in a dog and nothing else, and a migration only adds (.github/scripts/check_migrations.py), so it
-- stays as it was and nothing reads it.
ALTER TABLE pet_breeds ADD COLUMN IF NOT EXISTS animal text NOT NULL DEFAULT 'dog';

-- A row only goes in once, so what editors change (name, order, status) stays.
INSERT INTO pet_breeds (id, animal, label, emoji, model_url, thumbnail_url, clips, height_m, source, source_ref, status, sort_order) VALUES
  ('cheese-tabby', 'cat', '치즈태비', '🐱', '/gltf/pets/cheese-tabby.glb', '/gltf/pets/cheese-tabby.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:cheese-tabby', 'published', 21),
  ('mackerel-tabby', 'cat', '고등어태비', '🐱', '/gltf/pets/mackerel-tabby.glb', '/gltf/pets/mackerel-tabby.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:mackerel-tabby', 'published', 22),
  ('calico', 'cat', '삼색이', '🐱', '/gltf/pets/calico.glb', '/gltf/pets/calico.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:calico', 'published', 23),
  ('tuxedo', 'cat', '턱시도', '🐱', '/gltf/pets/tuxedo.glb', '/gltf/pets/tuxedo.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:tuxedo', 'published', 24),
  ('siamese', 'cat', '샴', '🐱', '/gltf/pets/siamese.glb', '/gltf/pets/siamese.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:siamese', 'published', 26),
  ('scottish-fold', 'cat', '스코티시폴드', '🐱', '/gltf/pets/scottish-fold.glb', '/gltf/pets/scottish-fold.webp', '{bark,idle,jump,lie,run,sit,walk,sit_hold,lie_hold}', 0.55, 'builtin', 'pets:scottish-fold', 'published', 28),
  ('long-tailed-tit', 'bird', '흰머리오목눈이', '🐦', '/gltf/pets/long-tailed-tit.glb', '/gltf/pets/long-tailed-tit.webp', '{}', 0.3, 'builtin', 'pets:long-tailed-tit', 'published', 29),
  ('sparrow', 'bird', '참새', '🐦', '/gltf/pets/sparrow.glb', '/gltf/pets/sparrow.webp', '{}', 0.3, 'builtin', 'pets:sparrow', 'published', 30),
  ('budgie', 'bird', '사랑앵무', '🐦', '/gltf/pets/budgie.glb', '/gltf/pets/budgie.webp', '{}', 0.3, 'builtin', 'pets:budgie', 'published', 31),
  ('cockatiel', 'bird', '왕관앵무', '🐦', '/gltf/pets/cockatiel.glb', '/gltf/pets/cockatiel.webp', '{}', 0.3, 'builtin', 'pets:cockatiel', 'published', 32),
  ('java-sparrow', 'bird', '문조', '🐦', '/gltf/pets/java-sparrow.glb', '/gltf/pets/java-sparrow.webp', '{}', 0.3, 'builtin', 'pets:java-sparrow', 'published', 33),
  ('bluebird', 'bird', '파랑새', '🐦', '/gltf/pets/bluebird.glb', '/gltf/pets/bluebird.webp', '{}', 0.3, 'builtin', 'pets:bluebird', 'published', 34)
ON CONFLICT (id) DO NOTHING;
