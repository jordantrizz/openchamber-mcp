import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  docs: [
    'index',
    {
      type: 'category',
      label: 'Getting started',
      collapsed: false,
      items: [
        'getting-started/installation',
        'getting-started/clients',
        'getting-started/configuration',
      ],
    },
    {
      type: 'category',
      label: 'Guides',
      collapsed: false,
      items: [
        'guides/streamable-http',
        'docker',
        'guides/docker-operations',
        'guides/security',
      ],
    },
    {
      type: 'category',
      label: 'Reference',
      collapsed: false,
      items: ['reference/tools', 'opencode-api', 'openchamber'],
    },
    {
      type: 'category',
      label: 'Contributing',
      collapsed: false,
      items: [
        'contributing/development',
        'contributing/releasing',
        'contributing/docs-site',
      ],
    },
    {
      type: 'category',
      label: 'History',
      collapsed: false,
      items: ['history/changelog', 'history/plan'],
    },
  ],
};

export default sidebars;
