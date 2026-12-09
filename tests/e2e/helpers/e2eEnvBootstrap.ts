const E2E_PORT = Number(process.env.E2E_PORT || 4179);
const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
const E2E_MONGO_URI =
  process.env.MONGO_URI?.trim() || 'mongodb://127.0.0.1:27017/localhub_test_e2e';

if (!/_test_/i.test(E2E_MONGO_URI)) {
  console.error(
    `[E2E Safety Guard] Refusing to start E2E server against non-test MONGO_URI (${E2E_MONGO_URI}).`
  );
  process.exit(1);
}

process.env.NODE_ENV = 'test';
process.env.DISABLE_HMR = 'true';
process.env.PORT = String(E2E_PORT);
process.env.MONGO_URI = E2E_MONGO_URI;
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'localhub_e2e_jwt_secret_key_for_isolated_tests_01';
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || 'localhub_e2e_refresh_secret_key_for_isolated_tests_01';
process.env.CLIENT_URL = E2E_BASE_URL;
process.env.APP_BASE_URL = E2E_BASE_URL;
process.env.CORS_ORIGINS = E2E_BASE_URL;
process.env.PAYMENT_GATEWAY_MODE = 'mock';
process.env.DELIVERY_PROVIDER_MODE = 'mock';
process.env.EMAIL_PROVIDER = 'mock';
process.env.SMS_PROVIDER = '';
process.env.WHATSAPP_PROVIDER = '';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.RATE_LIMIT_ENABLED = 'true';
process.env.RATE_LIMIT_STORE = 'memory';
process.env.RATE_LIMIT_AUTH_LOGIN_MAX = process.env.RATE_LIMIT_AUTH_LOGIN_MAX || '120';
process.env.RATE_LIMIT_AUTH_REGISTER_MAX = process.env.RATE_LIMIT_AUTH_REGISTER_MAX || '120';
process.env.RATE_LIMIT_PUBLIC_SEARCH_MAX = process.env.RATE_LIMIT_PUBLIC_SEARCH_MAX || '500';
