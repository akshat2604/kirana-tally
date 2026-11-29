import { describe, expect, it } from 'vitest';
import { apiUrlFromDevHost, FALLBACK_API_URL, refreshSavedApiUrl } from '../src/services/defaultApiUrl';

describe('apiUrlFromDevHost', () => {
  it('uses the dev server LAN IP with the API port', () => {
    expect(apiUrlFromDevHost('192.168.1.12:8083')).toBe('http://192.168.1.12:4000');
  });
  it('handles a scheme and path', () => {
    expect(apiUrlFromDevHost('exp://10.0.0.5:8081/--/home')).toBe('http://10.0.0.5:4000');
  });
  it('keeps localhost for the simulator', () => {
    expect(apiUrlFromDevHost('localhost:8081')).toBe('http://localhost:4000');
  });
  it('falls back when unknown or tunnelled', () => {
    expect(apiUrlFromDevHost(undefined)).toBe(FALLBACK_API_URL);
    expect(apiUrlFromDevHost('abc-anonymous-8081.exp.direct')).toBe(FALLBACK_API_URL);
  });
});

describe('refreshSavedApiUrl', () => {
  it('moves a stale LAN address to the current dev host', () => {
    expect(refreshSavedApiUrl('http://192.168.1.12:4000', '192.168.1.61:8081')).toBe('http://192.168.1.61:4000');
  });
  it('leaves cloud URLs, other ports, standalone builds and tunnels alone', () => {
    expect(refreshSavedApiUrl('https://kiran.example.com', '192.168.1.61:8081')).toBe('https://kiran.example.com');
    expect(refreshSavedApiUrl('http://192.168.1.12:5000', '192.168.1.61:8081')).toBe('http://192.168.1.12:5000');
    expect(refreshSavedApiUrl('http://192.168.1.12:4000', undefined)).toBe('http://192.168.1.12:4000');
    expect(refreshSavedApiUrl('http://192.168.1.12:4000', 'abc.exp.direct:80')).toBe('http://192.168.1.12:4000');
  });
});
