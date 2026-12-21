import { afterEach, expect, it } from 'vitest';
import { busyReasons, hold, holding, isBusy, onBusyChange, resetBusy, typing } from './busy';

afterEach(() => resetBusy());

it('counts holds per reason and releases each once', () => {
  const a = hold('sheet');
  const b = hold('sheet');
  expect(isBusy(['sheet'])).toBe(true);
  a();
  a();
  expect(isBusy(['sheet'])).toBe(true);
  b();
  expect(isBusy()).toBe(false);
});

it('tells listeners', () => {
  let n = 0;
  const off = onBusyChange(() => n++);
  const r = hold('sync');
  r();
  off();
  hold('sync');
  expect(n).toBe(2);
  expect(busyReasons()).toEqual(['sync']);
});

it('holding releases after the job, also when it fails', async () => {
  await holding('omr', async () => expect(isBusy(['omr'])).toBe(true));
  expect(isBusy(['omr'])).toBe(false);
  await expect(holding('backup', async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
  expect(isBusy(['backup'])).toBe(false);
});

it('typing: text fields yes, sliders and switches no', () => {
  const input = (type: string) => Object.assign(document.createElement('input'), { type });
  expect(typing(input('text'))).toBe(true);
  expect(typing(input('search'))).toBe(true);
  expect(typing(document.createElement('textarea'))).toBe(true);
  expect(typing(input('range'))).toBe(false);
  expect(typing(input('checkbox'))).toBe(false);
  expect(typing(document.createElement('button'))).toBe(false);
  const ed = document.createElement('div');
  ed.setAttribute('contenteditable', 'true');
  expect(typing(ed)).toBe(true);
  expect(typing(null)).toBe(false);
});
