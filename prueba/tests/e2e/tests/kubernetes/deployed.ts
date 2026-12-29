import {createHash} from 'node:crypto';

/** The file by which `deployed/prod` names a version. Everything else of the branch is the folder `extras/deploy/` of one commit. */
export const IMAGES_FILE = 'overlays/prod/images/kustomization.yaml';

export type Image = {newName: string; newTag: string; digest: string};
/** By the name that `extras/deploy/base` gives them. */
export type Version = Record<'northgate-api' | 'northgate-keycloak' | 'northgate-web', Image>;

/** As the job of CI writes it (E09, "What is in deployed/prod"). */
export const imagesFile = (version: Version): string => `apiVersion: kustomize.config.k8s.io/v1alpha1
kind: Component
images:
${Object.entries(version).map(([name, {newName, newTag, digest}]) => `  - name: ${name}
    newName: ${newName}
    newTag: ${newTag}
    digest: ${digest}
`).join('')}`;

export const reference = ({newName, newTag, digest}: Image): string => `${newName}:${newTag}@${digest}`;

/** A version whose images nobody built: for the tests that only read the manifests. */
export function madeUp(name: string): Version {
  const image = (part: string): Image => ({
    newName: `ghcr.io/somebody/something/${part}`, newTag: `release-${createHash('sha1').update(name).digest('hex')}`,
    digest: `sha256:${createHash('sha256').update(name + part).digest('hex')}`,
  });
  return {'northgate-api': image('api'), 'northgate-keycloak': image('keycloak'), 'northgate-web': image('web')};
}
