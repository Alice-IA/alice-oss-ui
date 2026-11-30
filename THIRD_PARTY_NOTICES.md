# Third-party assets

## Brain lattice — `src/ui/assets/brain-lattice.bin`

Derived from the HuBMAP Human Reference Atlas 3D Reference Object Library,
distributed through NIH 3D.

- **Original:** "3D Reference Organ for Brain, Male v1.3"
- **Authors:** Kristen Browne; Heidi Schlehlein (2023)
- **DOI:** https://doi.org/10.48539/HBM929.XKCL.339
- **Source file:** https://cdn.humanatlas.io/digital-objects/ref-organ/brain-male/v1.3/assets/3d-vh-m-allen-brain.glb
- **License:** Creative Commons Attribution 4.0 International (CC BY 4.0)
  https://creativecommons.org/licenses/by/4.0/
- **Upstream atlas:** Allen Human Reference Atlas–3D (Ding et al. 2016)

**Modifications made:** the 283 separate anatomical meshes were merged, the
vertices were centred and normalised to a 2-unit box, the surface was
subsampled to a sparse point set with a minimum-distance filter, and the
lattice edges were rebuilt from spatial proximity rather than mesh topology
because the source primitives do not share vertices. No geometry was
redistributed in its original form.

The full-resolution GLB is not vendored in this repository; only the reduced
point-and-edge lattice required for rendering is included.

### Required attribution

If this application is distributed, the following must appear in the About
section or an equivalent credits location:

> 3D brain model: "3D Reference Organ for Brain, Male v1.3" by Kristen Browne
> and Heidi Schlehlein, HuBMAP Human Reference Atlas, licensed CC BY 4.0.
> Modified: meshes merged, subsampled to a sparse lattice for real-time
> display.
> https://doi.org/10.48539/HBM929.XKCL.339

CC BY 4.0 requires attribution and an indication of changes. It does not
require sharing the application's source code.
