import {expect} from '@playwright/test';
import {NAMESPACE, ofKind, type KubeObject, type Labels} from './manifests';

/*
 * What the network policies of a list of manifests allow, by the rules of Kubernetes: a pod that no policy selects is open,
 * a connection must be allowed on both sides, and several policies add up. The tests with a cluster ask the real network.
 */
export type Place = {name: string} & ({labels: Labels; namespace: Labels} | {address: string});
type Selector = {matchLabels?: Labels; matchExpressions?: {key: string; operator: string; values?: string[]}[]};
type Peer = {podSelector?: Selector; namespaceSelector?: Selector; ipBlock?: {cidr: string; except?: string[]}};
type Port = {port?: number | string; endPort?: number; protocol?: string};
type Rule = {ports?: Port[]; from?: Peer[]; to?: Peer[]};

export const namespaceLabels = (name: string): Labels => ({'kubernetes.io/metadata.name': name});
export const pod = (name: string, labels: Labels, namespace = NAMESPACE): Place => ({name, labels, namespace: namespaceLabels(namespace)});

function selects(selector: Selector, labels: Labels): boolean {
  return Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value)
    && (selector.matchExpressions ?? []).every(({key, operator, values = []}) => {
      const is = {
        In: key in labels && values.includes(labels[key]), NotIn: !(key in labels) || !values.includes(labels[key]),
        Exists: key in labels, DoesNotExist: !(key in labels),
      }[operator];
      expect(is, `the operator ${operator}`).toBeDefined();
      return is;
    });
}

const number = (address: string): number => address.split('.').reduce((total, part) => total * 256 + Number(part), 0);
function contains(cidr: string, address: string): boolean {
  const [network, bits] = cidr.split('/');
  const size = 2 ** (32 - Number(bits));
  return !network.includes(':') && Math.floor(number(network) / size) === Math.floor(number(address) / size);
}

function isPeer(peer: Peer, place: Place, namespace: string): boolean {
  if ('address' in place) {
    return peer.ipBlock !== undefined && contains(peer.ipBlock.cidr, place.address)
      && !(peer.ipBlock.except ?? []).some((cidr) => contains(cidr, place.address));
  }
  // The address of a pod can be in a block too, and which one it gets is not known here: a block counts as any pod.
  if (peer.ipBlock !== undefined) {
    return true;
  }
  const inNamespace = peer.namespaceSelector === undefined
    ? place.namespace['kubernetes.io/metadata.name'] === namespace : selects(peer.namespaceSelector, place.namespace);
  return inNamespace && selects(peer.podSelector ?? {}, place.labels);
}

/** A port with a name counts as this one: which number it has is not known here. */
const hasPort = (rule: Rule, port: number, protocol: string): boolean => (rule.ports ?? []).length === 0
  || rule.ports!.some((one) => (one.protocol ?? 'TCP') === protocol
    && (one.port === undefined || typeof one.port === 'string' || (port >= one.port && port <= (one.endPort ?? one.port))));

function isOpen(policies: KubeObject[], side: 'Ingress' | 'Egress', self: Place, other: Place, port: number, protocol: string,
  namespace: string): boolean {
  if ('address' in self || self.namespace['kubernetes.io/metadata.name'] !== namespace) {
    return true;
  }
  const own = policies.filter(({spec}) => selects(spec.podSelector ?? {}, self.labels)
    && (spec.policyTypes ?? ['Ingress', ...(spec.egress ? ['Egress'] : [])]).includes(side));
  return own.length === 0 || own.some(({spec}) => ((side === 'Ingress' ? spec.ingress : spec.egress) ?? []).some((rule: Rule) => {
    const peers = (side === 'Ingress' ? rule.from : rule.to) ?? [];
    return hasPort(rule, port, protocol) && (peers.length === 0 || peers.some((peer) => isPeer(peer, other, namespace)));
  }));
}

/** The policies are the ones of one namespace, and nothing is known about the others. */
export function allows(objects: KubeObject[], from: Place, to: Place, port: number, protocol = 'TCP', namespace = NAMESPACE): boolean {
  const policies = ofKind(objects, 'NetworkPolicy');
  return isOpen(policies, 'Egress', from, to, port, protocol, namespace)
    && isOpen(policies, 'Ingress', to, from, port, protocol, namespace);
}
