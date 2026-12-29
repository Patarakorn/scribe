import { describe, expect, it } from 'vitest';

import { avatarCrop, avatarPath } from '@/lib/profile-logic';

describe('the profile picture', () => {
  it('is kept in the person’s own folder, as the database requires', () => {
    const path = avatarPath('00000000-0000-4000-8000-00000000000a', '11111111-1111-4111-8111-111111111111');
    expect(path).toBe('00000000-0000-4000-8000-00000000000a/avatar/11111111-1111-4111-8111-111111111111.jpg');
    expect(path).toMatch(/^00000000-0000-4000-8000-00000000000a\/avatar\/[0-9a-f-]{36}\.jpg$/);
  });
  it('is the middle square of a wide or a tall picture, made small', () => {
    expect(avatarCrop(4000, 3000)).toEqual({ crop: { originX: 500, originY: 0, width: 3000, height: 3000 }, size: { width: 512, height: 512 } });
    expect(avatarCrop(3000, 4000)).toEqual({ crop: { originX: 0, originY: 500, width: 3000, height: 3000 }, size: { width: 512, height: 512 } });
  });
  it('is never made larger than the picture that was picked', () => {
    expect(avatarCrop(300, 200)).toEqual({ crop: { originX: 50, originY: 0, width: 200, height: 200 }, size: { width: 200, height: 200 } });
  });
});
