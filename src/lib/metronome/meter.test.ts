import { describe, expect, it } from 'vitest';
import { accentLabel, groupedAccents, parseMeter, pulsePosition, quarterBpm, rampedBpm, tapTempo, tempoMark } from './meter';

describe('parseMeter', () => {
  it('reads simple, compound and odd meters', () => {
    expect(parseMeter('4/4')).toMatchObject({ beats: 4, note: 'quarter', accents: [2, 1, 1, 1] });
    expect(parseMeter('6/8')).toMatchObject({ beats: 2, note: 'dotted', subs: [1, 3, 6] });
    expect(parseMeter('12/8')).toMatchObject({ beats: 4, note: 'dotted' });
    expect(parseMeter('3/8')).toMatchObject({ beats: 3, note: 'eighth' });
    expect(parseMeter('7/8').accents).toEqual([2, 1, 2, 1, 2, 1, 1]);
    expect(parseMeter('2/2')).toMatchObject({ beats: 2, note: 'half' });
    expect(parseMeter('6/4').accents).toEqual([2, 1, 1, 2, 1, 1]);
  });
  it('falls back to 4/4', () => {
    expect(parseMeter(null).sig).toBe('4/4');
    expect(parseMeter('abc').sig).toBe('4/4');
    expect(parseMeter('4/3').sig).toBe('4/4');
  });
  it('groups 5/8 as 3+2', () => {
    expect(groupedAccents(5)).toEqual([2, 1, 1, 2, 1]);
  });
});

describe('tempo', () => {
  it('names tempos like the mockup', () => {
    expect(tempoMark(96).it).toBe('Andante');
    expect(tempoMark(82).it).toBe('Andante');
    expect(tempoMark(70).it).toBe('Adagio');
    expect(tempoMark(130).it).toBe('Allegro');
  });
  it('compares beat notes as quarters', () => {
    expect(quarterBpm(60, 'dotted')).toBe(90);
    expect(quarterBpm(60, 'half')).toBe(120);
  });
  it('taps tempo from the average gap and restarts after a pause', () => {
    let r = tapTempo([], 0);
    expect(r.bpm).toBeNull();
    r = tapTempo(r.taps, 500);
    expect(r.bpm).toBe(120);
    r = tapTempo(r.taps, 1100);
    expect(r.bpm).toBe(109);
    r = tapTempo(r.taps, 5000);
    expect(r.bpm).toBeNull();
  });
  it('speeds up every N bars until the target', () => {
    const ramp = { on: true, every: 8, step: 2, target: 70 };
    expect(rampedBpm(60, 0, ramp)).toBe(60);
    expect(rampedBpm(60, 8, ramp)).toBe(62);
    expect(rampedBpm(60, 100, ramp)).toBe(70);
    expect(rampedBpm(60, 100, { ...ramp, on: false })).toBe(60);
  });
});

describe('pulses', () => {
  it('places pulses in bars, beats and subdivisions', () => {
    expect(pulsePosition(0, 4, 2)).toEqual({ bar: 0, beat: 0, sub: 0 });
    expect(pulsePosition(3, 4, 2)).toEqual({ bar: 0, beat: 1, sub: 1 });
    expect(pulsePosition(9, 4, 2)).toEqual({ bar: 1, beat: 0, sub: 1 });
  });
  it('describes accents', () => {
    expect(accentLabel([2, 1, 1, 1])).toBe('第 1 拍');
    expect(accentLabel([2, 1, 2, 0])).toBe('第 1、3 拍 · 1 拍靜音');
    expect(accentLabel([1, 1])).toBe('沒有重音');
  });
});
