// side-effect module: must be the first import in mock/main.tsx so the stub
// exists before the App module graph (store.ts hydrates at import time)
import { installMockWavy } from './wavyMock';

installMockWavy();
