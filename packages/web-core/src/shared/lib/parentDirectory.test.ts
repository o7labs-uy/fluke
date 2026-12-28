import { describe, expect, it } from 'vitest';
import { getParentDirectory } from './parentDirectory';

describe('getParentDirectory', () => {
  it.each([
    ['C:\\Users\\Dani', 'C:\\Users'],
    ['C:\\Users', 'C:\\'],
    ['D:/dev/fluke', 'D:/dev'],
    ['D:\\dev\\', 'D:\\'],
    ['C:\\', '/'],
    ['\\\\nas\\repos\\app', '\\\\nas\\repos\\'],
    ['\\\\nas\\repos', '/'],
    ['/home/dani', '/home'],
    ['/home', '/'],
    ['/', '/'],
  ])('%s -> %s', (path, parent) => {
    expect(getParentDirectory(path)).toBe(parent);
  });
});
