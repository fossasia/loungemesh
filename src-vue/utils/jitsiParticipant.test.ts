import { describe, expect, it } from 'vitest';
import {
  displayNameFromParticipant,
  participantIdFromTrack,
  sanitizeParticipantProperties,
} from './jitsiParticipant';

describe('displayNameFromParticipant', () => {
  it('reads _displayName from Jitsi participant shape', () => {
    expect(displayNameFromParticipant({ _displayName: 'Alice' })).toBe('Alice');
  });

  it('returns undefined for missing or blank names', () => {
    expect(displayNameFromParticipant(null)).toBeUndefined();
    expect(displayNameFromParticipant({ _displayName: '  ' })).toBeUndefined();
  });
});

describe('participantIdFromTrack', () => {
  it('reads participant id from track', () => {
    expect(
      participantIdFromTrack({
        getParticipantId: () => 'peer-1',
      } as never),
    ).toBe('peer-1');
  });

  it('falls back to ownerId and returns undefined when neither is set', () => {
    expect(
      participantIdFromTrack({
        getParticipantId: () => undefined,
        ownerId: 'owner-9',
      } as never),
    ).toBe('owner-9');
    expect(
      participantIdFromTrack({
        getParticipantId: () => undefined,
      } as never),
    ).toBeUndefined();
  });
});

describe('sanitizeParticipantProperties', () => {
  it('keeps only primitive values', () => {
    expect(
      sanitizeParticipantProperties({
        speaking: true,
        handRaised: 'true',
        onStage: false,
        nested: { bad: true },
      }),
    ).toEqual({
      speaking: true,
      handRaised: 'true',
      onStage: false,
    });
  });

  it('returns an empty object for null or non-object input', () => {
    expect(sanitizeParticipantProperties(null)).toEqual({});
    expect(sanitizeParticipantProperties(undefined)).toEqual({});
  });

  it('reads primitive values from Map-backed lib-jitsi-meet _properties', () => {
    expect(
      sanitizeParticipantProperties(
        new Map<string, unknown>([
          ['avatarUrl', 'https://example.com/a.png'],
          ['nested', { bad: true }],
        ]),
      ),
    ).toEqual({
      avatarUrl: 'https://example.com/a.png',
    });
  });
});
