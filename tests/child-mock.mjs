// Preload for child processes started in tests: mock all external APIs.
import { installFetchMock } from './helpers.mjs';
installFetchMock('child_');
