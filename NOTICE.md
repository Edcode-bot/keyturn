# Credits and third-party notices

Keyturn is MIT licensed (see [LICENSE](LICENSE)). All Keyturn code was written during the
Aevum Builder Challenge #1 build window (16 Nov – 11 Dec 2026).

## Research credit

- **FairSwap** — Stefan Dziembowski, Lisa Eckey, Sebastian Faust, *"FairSwap: How to fairly exchange
  digital goods"*, ACM CCS 2018. https://eprint.iacr.org/2018/740
  Keyturn's dispute mechanism (the contract checks a "proof of misbehaviour" itself, so no judge is
  needed) is a simplified variant of FairSwap.

## Aevum Starter Kit

- **Aevum Starter Kit** — MIT License, Copyright (c) 2026 PQA Labs.
  https://github.com/qday-io/aevum-starter-kit
  Used as a reference for network settings, Foundry configuration and the Shanghai opcode check.
  `tools/check-shanghai.mjs` is adapted from the kit's file of the same name; the kit's MIT licence
  notice applies to that file:

  > Copyright (c) 2026 PQA Labs. Permission is hereby granted, free of charge, to any person obtaining a
  > copy of this software ... The above copyright notice and this permission notice shall be included in
  > all copies or substantial portions of the Software. (Full text: the MIT License, as in LICENSE.)

## Libraries (not copied; git submodules / npm packages with their own licences)

| Project | Licence | Source |
|---|---|---|
| forge-std v1.9.6 | MIT or Apache-2.0 | https://github.com/foundry-rs/forge-std |
| OpenZeppelin Contracts v5.1.0 | MIT | https://github.com/OpenZeppelin/openzeppelin-contracts |
| viem | MIT | https://github.com/wevm/viem |
| Next.js, React | MIT | https://github.com/vercel/next.js, https://github.com/facebook/react |
