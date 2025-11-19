/**
 * Text Formatter Utility
 * Cleans up CAPTE accreditation standard descriptions by removing
 * copyright notices, update stamps, and formatting bullet points.
 */

/**
 * Removes copyright text, CAPTE headers, and update stamps from description text
 */
export function stripCopyright(text: string): string {
  if (!text) return '';
  
  return text
    // Remove CAPTE document headers with dates
    .replace(/STANDARDS AND REQUIRED ELEMENTS FOR ACCREDITATION[^.]*\(Adopted[^\)]+\)[^.]*\.?\s*/gi, '')
    
    // Remove generic accreditation standards headers
    .replace(/ACCREDITATION STANDARDS?[^.]*\(?(Revised|Adopted|Effective)[^\)]*\)?\.?\s*/gi, '')
    
    // Remove copyright notices - multiple variations
    .replace(/©\s*\d{4,}(-\d{4,})?\s+(American Physical Therapy Association|APTA|CAPTE)[^.]*\.?\s*/gi, '')
    .replace(/Copyright\s*©?\s*\d{4,}(-\d{4,})?\s+[^.]{0,80}\.?\s*/gi, '')
    .replace(/All rights reserved\.?\s*/gi, '')
    
    // Remove CAPTE-specific identifiers
    .replace(/CAPTE\s+\d{4}[-\/]\d{2,4}\.?\s*/gi, '')
    .replace(/Commission on Accreditation in Physical Therapy Education[^.]*\.?\s*/gi, '')
    
    // Remove update stamps (Updated, Adopted, Stay Language, Final version, Revised, Effective)
    .replace(/\b(Final version:|Updated|Adopted|Stay Language|Revised|Effective|Approved)\s+[A-Z][a-z]+\s+\d{1,2},?\s+\d{4}[;,]?\s*/gi, '')
    
    // Remove multiple update stamps separated by semicolons
    .replace(/;\s*(Updated|Adopted|Stay Language|Revised|Effective|Approved)\s+[A-Z][a-z]+\s+\d{1,2},?\s+\d{4}\s*/gi, '')
    
    // Remove version numbers and document references
    .replace(/Version\s+\d+(\.\d+)?\.?\s*/gi, '')
    .replace(/Document\s+(ID|Number|#):?\s*[A-Z0-9-]+\.?\s*/gi, '')
    .replace(/Reference\s+(ID|Number|#):?\s*[A-Z0-9-]+\.?\s*/gi, '')
    
    // Remove page numbers and headers
    .replace(/Page\s+\d+\s+of\s+\d+\.?\s*/gi, '')
    .replace(/\[\s*Page\s+\d+\s*\]\.?\s*/gi, '')
    
    // Remove "Draft" or "Confidential" notices
    .replace(/\b(DRAFT|CONFIDENTIAL|FOR REVIEW ONLY|INTERNAL USE ONLY)[\s:]*\.?\s*/gi, '')
    
    // Remove legal disclaimers (common patterns)
    .replace(/This document (is|may be)[^.]{0,150}without[^.]{0,150}(permission|written consent)[^.]*\.?\s*/gi, '')
    .replace(/No part of this [^.]{0,100}may be reproduced[^.]*\.?\s*/gi, '')
    
    // Remove footnote markers and reference numbers in brackets
    .replace(/\[\d+\]/g, '')
    .replace(/\(\d+\)/g, '')
    
    // Remove common header/footer boilerplate
    .replace(/For additional information[^.]*visit[^.]*\.?\s*/gi, '')
    .replace(/Questions\s+regarding[^.]*contact[^.]*\.?\s*/gi, '')
    
    // Clean up multiple spaces
    .replace(/\s+/g, ' ')
    
    // Clean up multiple periods
    .replace(/\.{2,}/g, '.')
    
    // Clean up spacing around punctuation
    .replace(/\s+([,;.!?])/g, '$1')
    
    .trim();
}

/**
 * Formats bullet points with proper spacing and line breaks
 */
export function formatBullets(text: string): string {
  if (!text) return '';
  
  return text
    // Replace ● bullet with line break + standard bullet
    .replace(/\s*●\s*/g, '\n• ')
    
    // Add spacing after section headers
    .replace(/(Evidence of Compliance Narrative:)/gi, '\n\n$1\n')
    .replace(/(Appendices and On-site Material:)/gi, '\n\n$1\n')
    .replace(/(For developing programs only:)/gi, '\n\n$1\n')
    
    .trim();
}

/**
 * Main formatter - combines all formatting functions
 * Use this to clean up description text before displaying
 */
export function formatDescription(text: string): string {
  if (!text) return '';
  
  let formatted = stripCopyright(text);
  formatted = formatBullets(formatted);
  
  return formatted;
}
