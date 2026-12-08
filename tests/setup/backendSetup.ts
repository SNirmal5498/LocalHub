const DEFAULT_TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/localhub_test_vitest';

process.env.NODE_ENV = 'test';

const configuredUri = (process.env.TEST_MONGO_URI || process.env.MONGO_URI || '').trim();
process.env.MONGO_URI =
  configuredUri && /_test/i.test(configuredUri) ? configuredUri : DEFAULT_TEST_MONGO_URI;

process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'localhub_vitest_backend_jwt_secret_key_123456';
process.env.REFRESH_TOKEN_SECRET =
  process.env.REFRESH_TOKEN_SECRET || 'localhub_vitest_backend_refresh_secret_123456';
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || 'http://localhost:5173';
process.env.PAYMENT_GATEWAY_MODE = 'mock';
process.env.DELIVERY_PROVIDER_MODE = 'mock';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.EMAIL_PROVIDER = 'mock';
