import { describe, expect, it } from 'vitest';
import { assigneeKey, assigneeLabel, avatarUrl } from '../src/features/board-avatars/identity';

describe('board-avatars/identity', () => {
  it('builds avatarUrl from descriptor using collectionUrl', () => {
    expect(
      avatarUrl({ descriptor: 'aad.12345', imageUrl: 'https://fallback/img' }, '/DefaultCollection/Team'),
    ).toBe('/DefaultCollection/_apis/GraphProfile/MemberAvatars/aad.12345');
  });

  it('falls back to imageUrl or _links.avatar.href when descriptor is missing', () => {
    expect(avatarUrl({ imageUrl: 'https://example.com/a.png' })).toBe('https://example.com/a.png');
    expect(avatarUrl({ _links: { avatar: { href: 'https://example.com/b.png' } } })).toBe(
      'https://example.com/b.png',
    );
    expect(avatarUrl(null)).toBeNull();
  });

  it('formats assigneeLabel without duplicating short login', () => {
    expect(
      assigneeLabel({ displayName: 'Иванов Иван (Ivanov_II)', uniqueName: 'CORP\\Ivanov_II' }),
    ).toBe('Иванов Иван (Ivanov_II)');

    expect(
      assigneeLabel({ displayName: 'Иванов Иван', uniqueName: 'CORP\\Ivanov_II' }),
    ).toBe('Иванов Иван (CORP\\Ivanov_II)');

    expect(assigneeLabel('Петров Пётр')).toBe('Петров Пётр');
  });

  it('computes assigneeKey from uniqueName or displayName', () => {
    expect(assigneeKey({ uniqueName: 'u1', displayName: 'User 1' })).toBe('u1');
    expect(assigneeKey({ displayName: 'User 1' })).toBe('User 1');
    expect(assigneeKey('raw')).toBe('raw');
  });
});
