import { logger } from '../../config/logger';

export interface KycProvider {
  /** Create a provider-side case; MOCK just returns a reference and defers to admin review. */
  createCase(userId: number, type: string): Promise<{ providerRef: string }>;
}

class MockKycProvider implements KycProvider {
  async createCase(userId: number, type: string): Promise<{ providerRef: string }> {
    const providerRef = `MOCK-${type}-${userId}-${Date.now().toString(36)}`;
    logger.info('[kyc:mock] case created (admin will decide)', { userId, type, providerRef });
    return { providerRef };
  }
}

export const kycProvider: KycProvider = new MockKycProvider();
