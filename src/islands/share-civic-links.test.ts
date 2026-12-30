import {describe, expect, it} from 'vitest';
import type {CivicSubmissionLink} from '../core/types.js';
import {normalizeCivicLinks} from './share-civic-links.js';

describe('normalizeCivicLinks', () => {
  it('returns an empty array when input is undefined or empty', () => {
    // Act
    const fromUndefined = normalizeCivicLinks(undefined);
    const fromEmpty = normalizeCivicLinks([]);

    // Assert
    expect(fromUndefined).toEqual([]);
    expect(fromEmpty).toEqual([]);
  });

  it('drops entries with unsafe URLs or unpaired advocacy links', () => {
    // Arrange
    const links: CivicSubmissionLink[] = [
      {
        feedId: 'unsafe',
        agencyName: 'Unsafe Agency',
        publicCommentUrl: 'http://example.com/comment',
        riderAdvocacyUrl: 'javascript:alert(1)',
        riderAdvocacyLabel: 'Advocate',
      },
      {
        feedId: 'unpaired',
        agencyName: 'Unpaired Advocacy',
        riderAdvocacyUrl: 'https://example.org/union',
      },
    ];

    // Act
    const result = normalizeCivicLinks(links);

    // Assert
    expect(result).toEqual([]);
  });

  it('trims valid HTTPS links and falls back to feedId for blank agencyName', () => {
    // Arrange
    const links: CivicSubmissionLink[] = [
      {
        feedId: 'bart',
        agencyName: '   ',
        publicCommentUrl: '  https://bart.gov/contact  ',
        publicCommentLabel: '  Public comment  ',
        riderAdvocacyUrl: '  https://example.org/riders  ',
        riderAdvocacyLabel: '  Riders Union  ',
      },
    ];

    // Act
    const result = normalizeCivicLinks(links);

    // Assert
    expect(result).toEqual([
      {
        feedId: 'bart',
        agencyName: 'bart',
        publicCommentUrl: 'https://bart.gov/contact',
        publicCommentLabel: 'Public comment',
        riderAdvocacyUrl: 'https://example.org/riders',
        riderAdvocacyLabel: 'Riders Union',
      },
    ]);
  });

  it('omits blank optional publicCommentLabel while keeping valid official URL', () => {
    // Arrange
    const links: CivicSubmissionLink[] = [
      {
        feedId: 'caltrain',
        agencyName: 'Caltrain',
        publicCommentUrl: 'https://caltrain.com/comments',
        publicCommentLabel: '   ',
      },
    ];

    // Act
    const result = normalizeCivicLinks(links);

    // Assert
    expect(result).toEqual([
      {
        feedId: 'caltrain',
        agencyName: 'Caltrain',
        publicCommentUrl: 'https://caltrain.com/comments',
      },
    ]);
  });
});
