// Wardrobe panel, browser half.
//
// Registers a 衣柜 entry in the left sidebar (`sidebar.panellist`) and the
// photo-grid page it opens in the layout's root `main` keyed slot. The grid is
// the point of the panel — browsing family clothing photos is inconvenient in
// WeChat, so the page leads with large images, simple 人 / 类型 / 季节
// filters, and a click-to-enlarge viewer. Data comes from the same-origin
// read-only API the Host registers at `/api/wardrobe`; mutations happen
// through the conversation tools.

window.__ModuleLoader__.load({
  id: '@local/dsh-wardrobe',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'wardrobe';
    const PANEL_ID = 'wardrobe';

    const SEASONS = ['春', '夏', '秋', '冬', '四季'];

    const dict = {
      en: {
        panel: 'Wardrobe',
        title: 'Wardrobe',
        countSuffix: 'items',
        memberLabel: 'Who',
        typeLabel: 'Type',
        seasonLabel: 'Season',
        refresh: 'Refresh',
        all: 'All',
        loading: 'Loading wardrobe…',
        loadFailed: 'Wardrobe data is unavailable right now.',
        retry: 'Retry',
        emptyTitle: 'No clothing recorded yet',
        emptyHint: 'Send a photo in the WeChat chat, and the assistant will identify it and add it here.',
        noMatch: 'No items match the current filters.',
        noPhoto: 'No photo',
        viewLarge: 'View photo',
        readonlyHint: 'This panel is read-only — add or edit items in the chat.',
        closeHint: 'Click anywhere or press Esc to close',
      },
      zh: {
        panel: '衣柜',
        title: '衣柜',
        countSuffix: '件',
        memberLabel: '人',
        typeLabel: '类型',
        seasonLabel: '季节',
        refresh: '刷新',
        all: '全部',
        loading: '正在加载衣柜…',
        loadFailed: '暂时无法读取衣柜数据。',
        retry: '重试',
        emptyTitle: '还没有录入衣物',
        emptyHint: '在微信会话里拍一件衣服发给助手，识图后会自动录入到这里。',
        noMatch: '当前筛选条件下没有衣物。',
        noPhoto: '无照片',
        viewLarge: '看大图',
        readonlyHint: '面板只读 · 录入和改动在对话里说',
        closeHint: '点击任意处或按 Esc 关闭',
      },
    };

    /** Panel-scoped styles; rendered with the page so unmounting removes them.
     *  Only tokens from the live theme registry (Theme.listTokens) are used. */
    const CSS = `
      .wdp-page{height:100%;box-sizing:border-box;overflow-y:auto;display:flex;flex-direction:column;align-items:center;
        padding:28px clamp(24px,4vw,48px) 24px;color:var(--dsw-alias-label-primary,#1f2328);
        font-size:13px;line-height:1.45;}
      .wdp-column{width:100%;max-width:960px;display:flex;flex-direction:column;gap:12px;}
      .wdp-head{display:flex;align-items:center;gap:8px;}
      .wdp-title{font-size:20px;font-weight:600;margin:0;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .wdp-count{color:var(--dsw-alias-label-secondary,#5f6672);font-size:12px;white-space:nowrap;}
      .wdp-ghost{appearance:none;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));background:transparent;
        color:var(--dsw-alias-label-secondary,#5f6672);border-radius:8px;padding:4px 10px;font-size:12px;cursor:pointer;
        display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}
      .wdp-ghost:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328);}
      .wdp-ghost:disabled{opacity:.5;cursor:default;}
      .wdp-filters{display:flex;flex-wrap:wrap;gap:12px 24px;}
      .wdp-filter-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
      .wdp-filter-label{color:var(--dsw-alias-label-secondary,#5f6672);font-size:12px;margin-right:2px;}
      .wdp-chip{appearance:none;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));background:transparent;
        color:var(--dsw-alias-label-secondary,#5f6672);border-radius:999px;padding:3px 11px;font-size:12px;cursor:pointer;white-space:nowrap;}
      .wdp-chip:hover{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));color:var(--dsw-alias-label-primary,#1f2328);}
      .wdp-chip[data-active="true"]{background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));
        border-color:var(--dsw-alias-brand-primary,#247bbf);color:var(--dsw-alias-brand-primary,#247bbf);font-weight:600;}
      .wdp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px;align-items:stretch;}
      .wdp-card{border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:12px;overflow:hidden;
        background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.10));display:flex;flex-direction:column;}
      .wdp-photo{position:relative;width:100%;aspect-ratio:3/4;padding:0;border:none;
        background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));cursor:zoom-in;display:block;}
      .wdp-photo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;}
      .wdp-photo[data-static="true"]{cursor:default;}
      .wdp-photo-missing{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;
        color:var(--dsw-alias-state-idle-primary,#9aa0a6);font-size:12px;}
      .wdp-caption{padding:8px 10px;display:flex;flex-direction:column;gap:6px;}
      .wdp-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .wdp-desc{color:var(--dsw-alias-label-secondary,#5f6672);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .wdp-tags{display:flex;gap:4px;flex-wrap:wrap;}
      .wdp-tag{border-radius:6px;padding:1px 7px;font-size:11px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.14));
        color:var(--dsw-alias-label-secondary,#5f6672);white-space:nowrap;}
      .wdp-note{color:var(--dsw-alias-label-secondary,#5f6672);}
      .wdp-error{color:var(--dsw-alias-state-error-primary,#c4443c);}
      .wdp-row{display:flex;align-items:center;gap:10px;}
      .wdp-hint{color:var(--dsw-alias-state-idle-primary,#9aa0a6);font-size:12px;text-align:center;}
      .wdp-empty{margin:36px auto;text-align:center;color:var(--dsw-alias-label-secondary,#5f6672);display:flex;flex-direction:column;gap:8px;align-items:center;}
      .wdp-empty-title{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328);}
      .wdp-lightbox{position:fixed;inset:0;z-index:1000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
        background:var(--dsw-alias-bg-overlay,rgba(15,18,22,.78));cursor:zoom-out;padding:24px;}
      .wdp-lightbox img{max-width:min(92vw,860px);max-height:82vh;object-fit:contain;border-radius:10px;
        background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.10));cursor:default;}
      .wdp-lightbox-caption{color:rgba(242,243,245,.92);font-size:13px;text-align:center;}
      .wdp-lightbox-hint{color:rgba(242,243,245,.55);font-size:11px;}
      @media (max-width:767px){
        .wdp-page{padding:16px 12px;}
        .wdp-grid{grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;}
        .wdp-desc{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}
      }
    `;

    /** Sidebar glyph: a coat hanger. */
    function HangerIcon(props) {
      const size = (props && props.size) || 18;
      return h('svg', { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M12 6.2a2.2 2.2 0 1 1 2.2-2.2M12 6.2 3.2 13.4a1 1 0 0 0 .64 1.77h16.32a1 1 0 0 0 .64-1.77L12 6.2Z',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
        }));
    }

    /** One chip in a filter row. */
    function Chip({ label, active, onClick }) {
      return h('button', {
        className: 'wdp-chip', type: 'button', 'data-active': active ? 'true' : 'false',
        'aria-pressed': active, onClick,
      }, label);
    }

    /** Fullscreen photo viewer; closes on click anywhere or Escape. */
    function Lightbox({ item, t, onClose }) {
      React.useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      const caption = [item.name || [item.color, item.type].filter(Boolean).join(' ') || item.type, item.color, item.note]
        .filter(Boolean).join(' · ');
      return h('div', { className: 'wdp-lightbox', role: 'dialog', 'aria-modal': 'true', onClick: onClose },
        h('img', { src: item.photoUrl, alt: caption, onClick: (event) => event.stopPropagation() }),
        h('div', { className: 'wdp-lightbox-caption' }, caption),
        h('div', { className: 'wdp-lightbox-hint' }, t('closeHint')));
    }

    /** One clothing card: large photo first, caption below. */
    function ItemCard({ item, t, onOpen }) {
      const name = item.name || [item.color, item.type].filter(Boolean).join(' ') || item.type;
      const tags = [item.member, item.season].filter(Boolean);
      return h('div', { className: 'wdp-card', title: item.note || undefined },
        h('button', {
          className: 'wdp-photo', type: 'button',
          'data-static': item.photoUrl ? 'false' : 'true',
          'aria-label': item.photoUrl ? `${t('viewLarge')}：${name}` : undefined,
          disabled: !item.photoUrl,
          onClick: item.photoUrl ? () => onOpen(item) : undefined,
        },
          item.photoUrl
            ? h('img', { src: item.photoUrl, alt: name, loading: 'lazy' })
            : h('div', { className: 'wdp-photo-missing' }, h(HangerIcon, { size: 28 }), t('noPhoto'))),
        h('div', { className: 'wdp-caption' },
          h('div', { className: 'wdp-name' }, name),
          item.note ? h('div', { className: 'wdp-desc' }, item.note) : null,
          h('div', { className: 'wdp-tags' },
            tags.map((tag) => h('span', { className: 'wdp-tag', key: tag }, tag))),
        ),
      );
    }

    async function fetchJson(url, signal) {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    function WardrobePage({ t }) {
      const [data, setData] = React.useState(null); // { items, stats } | null
      const [loading, setLoading] = React.useState(true);
      const [error, setError] = React.useState(false);
      const [reloadTick, setReloadTick] = React.useState(0);
      const [member, setMember] = React.useState('');
      const [type, setType] = React.useState('');
      const [season, setSeason] = React.useState('');
      const [lightbox, setLightbox] = React.useState(null);

      React.useEffect(() => {
        const controller = new AbortController();
        setError(false);
        setLoading(true);
        fetchJson('/api/wardrobe/items', controller.signal)
          .then((answer) => {
            if (controller.signal.aborted) return;
            setData(answer);
            setLoading(false);
          })
          .catch((err) => {
            if (controller.signal.aborted || err.name === 'AbortError') return;
            setError(true);
            setLoading(false);
          });
        return () => controller.abort();
      }, [reloadTick]);

      const items = (data && Array.isArray(data.items)) ? data.items : [];

      // Member chips follow the row's configured roster; items recorded under
      // other names still surface so no one becomes unfilterable.
      const membersPresent = [];
      for (const item of items) {
        if (item.member && !membersPresent.includes(item.member)) membersPresent.push(item.member);
      }
      const memberOptions = (Array.isArray(data?.members) && data.members.length > 0)
        ? [...new Set([...data.members, ...membersPresent])]
        : membersPresent;

      // Filter options derive from what is actually in the wardrobe, in a
      // fixed order, so empty categories never show as dead chips.
      const typesPresent = [];
      const seasonsPresent = [];
      for (const item of items) {
        if (item.type && !typesPresent.includes(item.type)) typesPresent.push(item.type);
        if (item.season && item.season !== '四季' && !seasonsPresent.includes(item.season)) seasonsPresent.push(item.season);
      }
      const typeOptions = typesPresent.sort((a, b) => a.localeCompare(b, 'zh'));
      const seasonOptions = SEASONS.filter((s) => seasonsPresent.includes(s));

      const filtered = items.filter((item) => {
        if (member && item.member !== member) return false;
        if (type && item.type !== type) return false;
        if (season && item.season !== season && item.season !== '四季') return false;
        return true;
      });
      const isFiltered = member !== '' || type !== '' || season !== '';
      const countLabel = isFiltered
        ? `${filtered.length} / ${items.length} ${t('countSuffix')}`
        : `${items.length} ${t('countSuffix')}`;

      const chipRow = (label, value, setValue, options) => h('div', { className: 'wdp-filter-row' },
        h('span', { className: 'wdp-filter-label' }, label),
        h(Chip, { label: t('all'), active: value === '', onClick: () => setValue('') }),
        options.map((option) => h(Chip, {
          key: option, label: option, active: value === option, onClick: () => setValue(value === option ? '' : option),
        })));

      const reload = () => setReloadTick((tick) => tick + 1);

      return h('div', { className: 'wdp-page' },
        h('style', null, CSS),
        h('div', { className: 'wdp-column' },
          h('div', { className: 'wdp-head' },
            h('h1', { className: 'wdp-title' }, t('title')),
            data !== null && h('span', { className: 'wdp-count' }, countLabel),
            h('button', {
              className: 'wdp-ghost', type: 'button', onClick: reload, disabled: loading,
            }, t('refresh'))),
          error && h('div', { className: 'wdp-row' },
            h('span', { className: 'wdp-note wdp-error' }, t('loadFailed')),
            h('button', { className: 'wdp-ghost', type: 'button', onClick: reload }, t('retry'))),
          !error && loading && data === null && h('div', { className: 'wdp-note' }, t('loading')),
          !error && data !== null && items.length === 0 && h('div', { className: 'wdp-empty' },
            h(HangerIcon, { size: 40 }),
            h('div', { className: 'wdp-empty-title' }, t('emptyTitle')),
            h('div', null, t('emptyHint'))),
          !error && data !== null && items.length > 0 && h(React.Fragment, null,
            h('div', { className: 'wdp-filters' },
              chipRow(t('memberLabel'), member, setMember, memberOptions),
              typeOptions.length > 0 && chipRow(t('typeLabel'), type, setType, typeOptions),
              seasonOptions.length > 0 && chipRow(t('seasonLabel'), season, setSeason, seasonOptions)),
            filtered.length === 0
              ? h('div', { className: 'wdp-empty' }, h('div', null, t('noMatch')))
              : h('div', { className: 'wdp-grid' },
                filtered.map((item) => h(ItemCard, { key: item.id, item, t, onOpen: setLightbox }))),
            h('div', { className: 'wdp-hint' }, t('readonlyHint'))),
        ),
        lightbox !== null && h(Lightbox, { item: lightbox, t, onClose: () => setLightbox(null) }),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        ctx.effect(() => ctx.locale.register(NS, dict), 'wardrobe: dictionaries');
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 6,
          label: () => t('panel'),
          locale: NS,
        }, HangerIcon)), 'wardrobe: sidebar entry');
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, WardrobePage)), 'wardrobe: main page');
      },
    };
  },
});
