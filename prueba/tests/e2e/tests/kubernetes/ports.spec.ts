import {expect, test} from '@playwright/test';
import {ReservedPort} from '../ports';
import {WebServer} from './other-program';

test('E09_AC8 a port of a test stays closed and is refused to every other test until it is given back, and so is a port of another program', async () => {
  const mine = await ReservedPort.reserve();
  try {
    await expect(fetch(`http://127.0.0.1:${mine.port}/`)).rejects.toThrow();
    expect(await ReservedPort.take(mine.port)).toBeUndefined();
  } finally {
    await mine.release();
  }

  for (const host of ['127.0.0.1', '::1']) {
    const next = await ReservedPort.reserve();
    // The reservation is only for tests. Another program can still listen there.
    const other = await WebServer.start(host, next.port);
    await next.release();
    try {
      expect(await ReservedPort.take(next.port), host).toBeUndefined();
    } finally {
      await other.stop();
    }
  }

  // A port that was given back can be taken. Another run can be faster, so each look is at another port.
  await expect.poll(async () => {
    const given = await ReservedPort.reserve();
    await given.release();
    const taken = await ReservedPort.take(given.port);
    await taken?.release();
    return taken?.port === given.port;
  }).toBe(true);
});
