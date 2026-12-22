import { QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { queryClient } from './query-client';

export interface MountReactOptions {
  shadowDom?: boolean;
  shadowStyles?: string;
}

const mountedRoots = new WeakMap<Element, Root>();

export function mountReactWidget(
  hostElement: Element,
  node: ReactNode,
  options: MountReactOptions = {},
): Root {
  let root = mountedRoots.get(hostElement);
  if (!root) {
    let mountTarget: Element | ShadowRoot = hostElement;
    if (options.shadowDom) {
      const shadow = hostElement.shadowRoot ?? hostElement.attachShadow({ mode: 'open' });
      if (options.shadowStyles && !shadow.querySelector('style[data-ado-ext]')) {
        const style = document.createElement('style');
        style.dataset.adoExt = 'true';
        style.textContent = options.shadowStyles;
        shadow.appendChild(style);
      }
      const container = shadow.querySelector('[data-ado-ext-root]') ?? document.createElement('div');
      if (!container.parentNode) {
        container.setAttribute('data-ado-ext-root', 'true');
        shadow.appendChild(container);
      }
      mountTarget = container;
    }

    root = createRoot(mountTarget);
    mountedRoots.set(hostElement, root);
  }

  root.render(createElement(QueryClientProvider, { client: queryClient }, node));
  return root;
}

export function unmountReactWidget(hostElement: Element): void {
  const root = mountedRoots.get(hostElement);
  if (!root) return;
  root.unmount();
  mountedRoots.delete(hostElement);
}
