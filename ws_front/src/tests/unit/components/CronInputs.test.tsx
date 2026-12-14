import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HourCronInput, randomHourCron } from '../../../Pages/components/CronInputs';

describe('CronInputs', () => {
  it('randomHourCron renvoie une heure au format du cron (« 3h05 »)', () => {
    for (let i = 0; i < 50; i++) {
      const match = randomHourCron().match(/^(\d{1,2})h(\d{2})$/);
      expect(match).not.toBeNull();
      expect(Number(match?.[1])).toBeLessThan(24);
      expect(Number(match?.[2])).toBeLessThan(60);
    }
  });

  it('le bouton de HourCronInput met une heure aléatoire', () => {
    const onChange = vi.fn();
    render(<HourCronInput value="" onChange={onChange} />);

    fireEvent.click(screen.getByTitle('Heure aléatoire'));

    expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^\d{1,2}h\d{2}$/));
  });
});
