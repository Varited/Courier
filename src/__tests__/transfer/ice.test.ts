import { describe, it, expect, vi } from 'vitest';
import { buildRtcConfiguration, fetchIceServers } from '../../lib/transfer/ice';
import type { IceServersResponse } from '../../lib/transfer/types';

describe('ICE server fetching and RTCConfiguration assembly', () => {
  it('fetches ICE servers with bearer token and builds RTCConfiguration', async () => {
    const payload: IceServersResponse = {
      ice_servers: [
        { urls: 'stun:stun.l.google.com:19302' },
        {
          urls: 'turn:a.relay.metered.ca:80',
          username: 'metered-user',
          credential: 'metered-pass',
        },
      ],
      ttl_seconds: 3600,
    };

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await fetchIceServers({
      baseUrl: 'https://api.courier.example/',
      authToken: 'test-jwt',
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.courier.example/api/v1/rtc/ice-servers',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-jwt',
        }),
      }),
    );
    expect(result).toEqual(payload.ice_servers);

    const rtcConfig = buildRtcConfiguration(result);
    expect(rtcConfig.iceServers).toHaveLength(2);
    expect(rtcConfig.iceServers?.[0]).toEqual({ urls: 'stun:stun.l.google.com:19302' });
    expect(rtcConfig.iceServers?.[1]).toEqual({
      urls: 'turn:a.relay.metered.ca:80',
      username: 'metered-user',
      credential: 'metered-pass',
    });
  });

  it('throws when the ICE endpoint returns a non-OK status', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    );

    await expect(
      fetchIceServers({
        baseUrl: 'https://api.courier.example',
        authToken: 'bad-token',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/401/);
  });

  it('throws when the server responds with an empty ice_servers array', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ice_servers: [] }), { status: 200 }),
    );

    await expect(
      fetchIceServers({
        baseUrl: 'https://api.courier.example',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/ICE/i);
  });

  it('supports relay-only transport policy override when requested', () => {
    const config = buildRtcConfiguration(
      [{ urls: 'turn:a.relay.metered.ca:80', username: 'u', credential: 'p' }],
      { iceTransportPolicy: 'relay' },
    );
    expect(config.iceTransportPolicy).toBe('relay');
  });
});
