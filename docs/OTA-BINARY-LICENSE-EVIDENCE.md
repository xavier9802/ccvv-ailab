# Exact binary license evidence (candidate 47863946886)

Core and Worker built and passed isolated synthetic image smoke. The candidate failed at the automated image license gate: two Node records and one Docker CLI main binary remain NOASSERTION. Official notices already included are not automatically attributed by Syft.

This PR reuses immutable candidate images, copies files from stopped containers, verifies binary hashes and upstream notice blobs, records Go build metadata, and collects notices from the pinned Docker CLI source and vendor tree. No new candidate build, release intent, waiver, signing or publication. Results are evidence, not license clearance or full platform acceptance. Review linked dependencies and distribution obligations and independently bind the evidence before declaring clearance. Existing hosted quota only.
