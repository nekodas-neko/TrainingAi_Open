-- #4943: replace every friend code with TAI- and eight random characters (owner, 22 Dec). Codes
-- already shared stop working.
--
-- Changes users.friend_code and nothing else. A row with no code keeps none (the next sign-in makes
-- one), and a code already in the new format is left alone, so running this again, or on a new
-- database, changes nothing.
--
-- The alphabet matches FRIEND_CODE_ALPHABET in lib/data/postgres/friend-code.ts. The randomness is
-- gen_random_uuid()'s: bytes 6 and 8 carry fixed version bits and are skipped, and a byte of 248 or
-- more is dropped so that each of the 31 characters is equally likely.
DO $$
DECLARE
  alphabet CONSTANT text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  r record;
  bytes bytea;
  body text;
  v int;
BEGIN
  FOR r IN
    SELECT id FROM users
    WHERE friend_code IS NOT NULL AND friend_code !~ ('^TAI-[' || alphabet || ']{8}$')
    ORDER BY id
  LOOP
    FOR attempt IN 1..10 LOOP
      body := '';
      WHILE length(body) < 8 LOOP
        bytes := uuid_send(gen_random_uuid());
        FOR i IN 0..15 LOOP
          v := get_byte(bytes, i);
          IF i NOT IN (6, 8) AND v < 248 AND length(body) < 8 THEN
            body := body || substr(alphabet, v % 31 + 1, 1);
          END IF;
        END LOOP;
      END LOOP;
      BEGIN
        UPDATE users SET friend_code = 'TAI-' || body WHERE id = r.id;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF attempt = 10 THEN RAISE; END IF;
      END;
    END LOOP;
  END LOOP;
END $$;
