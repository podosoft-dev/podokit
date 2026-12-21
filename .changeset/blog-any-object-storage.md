---
"@podosoft/podokit-module-blog": patch
---

The blog works with every object storage provider. It imported files that only the `object-storage-s3` module has, so in a project with `object-storage` set to `local` the API did not type-check or start after `podo add blog`. Its images now go through the project's selected provider, under the same keys, so images that are in S3 already stay where they are.

An image that the storage cannot deliver at the moment is now answered as a server error instead of 404, which only a missing image gets.
