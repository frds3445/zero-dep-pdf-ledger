# Security Policy

## Scope

This repository provides a pure Web Standard PDF `/FlateDecode` decompression extractor, integer-cents multi-account ledger, and Crockford Base32 HMAC-SHA256 document sealing library. Key threat boundaries include CWE-409 decompression bombs, IEEE-754 floating-point drift in financial totals, and canonical preimage collision across delimited fields.

## Supported Versions

Only the current tip of the `main` branch receives security updates.

## Reporting a Vulnerability

Do not disclose decompression bomb bypasses, integer overflow vectors, biased PRNG/encoding defects, or HMAC forgery inputs in public issues.

Send private reports via GitHub Private Vulnerability Reporting, `frds3445@gmail.com`, or `security@kalopsia.me` with reproduction test cases, byte payloads, and affected functions.

Acknowledgement is sent within 72 hours, followed by coordinated remediation and unit test verification before advisory publication.
