// Imported first by a test that needs the app in database mode: imports run before any statement in the test file.
process.env.FFC_LEADS_DATABASE_URL = "postgres://test.invalid/never-used";
process.env.FFC_IP_HASH_SALT ||= "test-salt-not-a-secret";
