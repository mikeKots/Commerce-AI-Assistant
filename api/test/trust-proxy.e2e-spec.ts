import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';

const LIMIT = 2;

// Tests connect from 127.0.0.1, so 'loopback' plays the store's nginx.
describe('TRUST_PROXY (e2e)', () => {
  let app: INestApplication<App>;

  // Env is read when app.module is IMPORTED: a fresh import per value.
  const start = async (trustProxy: string) => {
    process.env.RATE_LIMIT_PER_MINUTE = String(LIMIT);
    process.env.TRUST_PROXY = trustProxy;
    vi.resetModules();
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  };

  const statuses = async (...forwardedFor: string[]) => {
    const codes: number[] = [];
    for (const xff of forwardedFor) {
      const res = await request(app.getHttpServer())
        .get('/products/999')
        .set('X-Forwarded-For', xff);
      codes.push(res.status);
    }
    return codes;
  };

  afterEach(async () => {
    await app.close();
  });

  it('trusted proxy: each shopper has their own budget', async () => {
    await start('loopback');
    expect(await statuses('203.0.113.1', '203.0.113.1', '203.0.113.1')).toEqual(
      [404, 404, 429],
    );
    expect(await statuses('203.0.113.2')).toEqual([404]);
  });

  // nginx appends the address it saw; whatever the client sent stays left of it.
  it('trusted proxy: a forged header does not give a new budget', async () => {
    await start('loopback');
    expect(
      await statuses(
        '198.51.100.1, 203.0.113.1',
        '198.51.100.2, 203.0.113.1',
        '198.51.100.3, 203.0.113.1',
      ),
    ).toEqual([404, 404, 429]);
  });

  it.each([
    ['unset', ''],
    ['another address', '10.0.0.5'],
  ])('%s: the header is ignored', async (_, trustProxy) => {
    await start(trustProxy);
    expect(await statuses('203.0.113.1', '203.0.113.2', '203.0.113.3')).toEqual(
      [404, 404, 429],
    );
  });
});
