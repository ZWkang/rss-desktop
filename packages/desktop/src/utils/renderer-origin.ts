type RendererLocation = Pick<Location, 'origin' | 'protocol'>;

export function getTrustedRendererMessageOrigin(location: RendererLocation): string {
  return location.protocol === 'file:' ? 'null' : location.origin;
}
