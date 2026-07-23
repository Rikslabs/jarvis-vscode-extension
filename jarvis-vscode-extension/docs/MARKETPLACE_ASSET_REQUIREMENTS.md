# Marketplace asset requirements

## Current status

Public Marketplace publication remains blocked. The repository has a packageable extension and a repository-owned Activity Bar SVG, but it does not currently contain a separately reviewed Marketplace listing icon or sanitized product screenshots/demo.

## Required before publication

### Marketplace identity

- Verify the Marketplace publisher account and namespace owner.
- Confirm the final display name, description, repository links, license ownership, and issue tracker.
- Obtain explicit organizational publication authorization.
- Do not reuse third-party product, character, franchise, provider, or company branding.

### Icon

- Provide an original or clearly licensed Marketplace-compatible icon.
- Keep the source asset and license/provenance record under repository control.
- Validate appearance at Marketplace thumbnail sizes and against light and dark surroundings.
- Add the manifest `icon` field only after the asset and ownership are reviewed.
- Do not present the existing Activity Bar icon as a reviewed Marketplace icon without that review.

### Screenshots and demonstrations

- Use only repository-owned, intentionally captured material.
- Remove personal usernames, absolute paths, account details, tokens, secrets, private repositories, notifications, unrelated applications, and debugging failures.
- Show implemented behavior only.
- Provide concise alt text and captions.
- Do not fabricate screenshots or imply autonomous, provider, platform, or security capabilities that are not implemented and verified.

### Badges and external links

- Add badges only when their targets and claims are valid and maintained.
- Do not claim endorsement or official association with VS Code, Microsoft, OpenAI, Ollama, Marvel, or another provider.
- Revalidate every external link immediately before publication.

## Security contact

A private vulnerability-reporting contact is not established in the repository. Public publication remains blocked until a maintainable private reporting route is selected, documented, and authorized. No address or service should be invented for release preparation.

## Asset acceptance checklist

- [ ] Publisher identity verified.
- [ ] Original or licensed Marketplace icon reviewed.
- [ ] Icon provenance recorded.
- [ ] Screenshots/demo available and sanitized.
- [ ] Alt text and captions reviewed.
- [ ] No personal paths, credentials, private repository names, or unrelated accounts visible.
- [ ] No unsupported compatibility, benchmark, security, or autonomy claims.
- [ ] Private vulnerability-reporting route established.
- [ ] Final package contents inspected.
- [ ] Publication explicitly authorized.
