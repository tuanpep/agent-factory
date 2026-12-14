# UI component reference

This template renders **Mantine**, already styled with an Ant Design-inspired skin. Ant Design is a visual reference, not a runtime dependency: use `@mantine/core` imports and Mantine props and behavior. Matching colors and shapes does not make the packages' APIs, accessibility behavior, or features interchangeable; an actual `antd` migration would require a separate dependency, component rewrites, and behavioral testing.

## Installed Mantine core catalog

The following is the complete component-family catalog for installed `@mantine/core` **9.7.4**, based on `node_modules/@mantine/core/lib/components/index.d.ts` and `lib/core/index.d.ts`. Names are root-package exports. Compound parts such as `Button.Group`, `Modal.Header`, and their separately exported names are grouped under their owner rather than repeated as independent families. Categories are for discovery, not API boundaries. This excludes functions, hooks and types, and optional Mantine packages.

- **Actions and navigation:** ActionBar, ActionIcon, Anchor, Breadcrumbs, Burger, Button, CloseButton, CopyButton, Menu, Menubar, NavLink, Pagination, Stepper, Tabs, Toolbar, UnstyledButton.
- **Inputs and selection:** AngleSlider, Autocomplete, Cascader, Checkbox, Chip, ColorInput, ColorPicker, Combobox, ComboboxPopover, Fieldset, FileButton, FileInput, Input, InputBase, JsonInput, MaskInput, MultiSelect, NativeSelect, NumberInput, PasswordInput, Pill, PillsInput, PinInput, Radio, Rating, SegmentedControl, Select, Slider, Switch, TagsInput, Textarea, TextInput, Toggle, TreeSelect.
- **Display and typography:** Avatar, BackgroundImage, Badge, Blockquote, Card, Code, ColorSwatch, DataList, EmptyState, Highlight, Image, Indicator, Kbd, List, Mark, NumberFormatter, Paper, Progress, RingProgress, RollingNumber, SemiCircleProgress, Skeleton, Spoiler, Table, Text, ThemeIcon, Timeline, Title, Tree, Typography.
- **Layout:** AppShell, AspectRatio, Center, Container, Divider, Flex, Grid, Group, Marquee, OverflowList, ScrollArea, Scroller, SimpleGrid, Space, Splitter, Stack.
- **Overlays and feedback:** Accordion, Affix, Alert, Collapse, Dialog, Drawer, FloatingWindow, HoverCard, Loader, LoadingOverlay, Modal, ModalBase, Notification, Overlay, Popover, Tooltip, Tour, Transition.
- **Infrastructure and low-level pieces:** Box, ColorSchemeScript, DirectionProvider, FloatingArrow, FloatingIndicator, FocusTrap, HeadlessMantineProvider, InlineStyles, MantineProvider, MantineThemeProvider, Portal, RemoveScroll, VisuallyHidden. `NativeScrollArea` is exported with ModalBase; ComboboxPopover's target and other compound parts belong to their respective families.
- **Document navigation:** TableOfContents.

See the [Mantine component documentation](https://mantine.dev/core/package/) and installed declarations for compound exports, props and version-specific behavior.

## Ant Design 6.x catalog

The [official Ant Design components overview](https://ant.design/components/overview/) lists the following for 6.x (overview snapshot: 6.7.1). This is a reference catalog, not a list of installed components. `Icon` is documented alongside components but uses the separate Ant icons package; `Util` is a utilities page, not a component. Third-party ProComponents are outside this catalog.

- **General:** Button, FloatButton, Icon, Typography.
- **Layout:** Divider, Flex, Grid, Layout, Masonry, Space, Splitter.
- **Navigation:** Anchor, Breadcrumb, Dropdown, Menu, Pagination, Steps, Tabs.
- **Data entry:** AutoComplete, Cascader, Checkbox, ColorPicker, DatePicker, Form, Input, InputNumber, Mentions, Radio, Rate, Select, Slider, Switch, TimePicker, Transfer, TreeSelect, Upload.
- **Data display:** Avatar, Badge, Calendar, Card, Carousel, Collapse, Descriptions, Empty, Image, List (deprecated), Listy, Popover, QRCode, Segmented, Statistic, Table, Tag, Timeline, Tooltip, Tour, Tree.
- **Feedback:** Alert, Drawer, Message, Modal, Notification, Popconfirm, Progress, Result, Skeleton, Spin, Watermark.
- **Other:** Affix, App, BorderBeam, ConfigProvider; Util (utilities).

## Choosing equivalents

These are starting points, not drop-in replacements. Check interaction, controlled state, accessibility, and styling for each use case.

| Ant Design concept                         | Mantine starting point                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Button, FloatButton                        | Button, ActionIcon or Affix + ActionIcon                                                                           |
| Typography, Layout, Space                  | Text / Title, AppShell, Group / Stack / Space                                                                      |
| Dropdown, Menu, Steps                      | Menu or Popover, NavLink / Menu, Stepper                                                                           |
| AutoComplete, InputNumber, Rate            | Autocomplete, NumberInput, Rating                                                                                  |
| Input, Select, Cascader, TreeSelect        | TextInput / Input, Select, Cascader, TreeSelect                                                                    |
| Form, Upload                               | `@mantine/form` with core inputs; FileInput / FileButton for file selection, with upload logic supplied by the app |
| Collapse, Descriptions, Tag, Segmented     | Accordion, DataList, Badge, SegmentedControl                                                                       |
| Spin, Message, Popconfirm                  | Loader / LoadingOverlay, Notification, Popover plus confirmation actions                                           |
| DatePicker, TimePicker, Calendar, Carousel | No equivalent in installed core; assess optional packages or another implementation separately                     |
| Transfer, QRCode, Watermark, BorderBeam    | No direct core equivalent; compose or select a suitable dependency when needed                                     |

Similarly named components can differ: Mantine `Collapse` is an expand/collapse transition, whereas Ant `Collapse` is an accordion. Mantine `Anchor` is a link, whereas Ant `Anchor` is in-page navigation; consider TableOfContents for the latter. Ant `Badge` and Mantine `Badge` are not equivalent in every usage; consider Indicator for a status dot or count.

## Customization layers

1. For a single use, prefer component props, variants and the [Mantine Styles API](https://mantine.dev/styles/styles-api/) (`classNames` / `styles`). Preserve focus, disabled and error states.
2. For shared design values, use `lib/theme/antd-tokens.ts` and the theme exports in `theme.ts`. Layout primitives and typography such as Title can inherit shared tokens without a bespoke component skin.
3. For reusable component defaults and styles, use the existing theme registry in `lib/theme/components.ts` and its form, display, navigation and overlay component files. `antd.css` supplies shared CSS and interaction-state overrides on top of Mantine CSS. Check inheritance before adding an override to a primitive such as CloseButton; it may affect multiple owners.
4. For a missing visual treatment, such as an icon-only control or Burger, compare the intended state and context before adding a shared override. ThemeIcon is an icon container, not automatically an Ant component equivalent. Test all affected sizes and states rather than assuming visual equivalence.

When translating a design from [Ant's theme docs](https://ant.design/docs/react/customize-theme/), use `ConfigProvider.theme.token` and `theme.components` as references for shared and component-specific values, respectively. Apply those values through Mantine's theme rather than copying Ant configuration. Ant's semantic `classNames` and `styles` slots are not interchangeable with Mantine's Styles API slots; check the component's own docs before targeting one.

### Console coverage

- **Component-level customization:** ActionIcon, Accordion, Alert, Anchor, AppShell, Avatar, Badge, Burger, Button, Card, Checkbox, CloseButton (including Drawer and Modal), Divider, Drawer, Modal, NativeSelect, NavLink, Paper, Progress, Radio, SegmentedControl, Select, Switch, Table, Tabs, Text, Textarea, TextInput, ThemeIcon, Tooltip.
- **Used with shared tokens in console screens:** ActionBar, Avatar.Group, Breadcrumbs, Checkbox.Card, Chip, CopyButton, DataList, EmptyState, FileInput, Highlight, Kbd, Menu, Pagination, PasswordInput, Radio.Card, RingProgress, Slider, Spoiler, Stepper, TagsInput, Timeline.
- **Shared tokens and composition only:** Box, Container, Flex, Grid, Group, ScrollArea, SimpleGrid, Stack, Title. These retain Mantine layout, scrolling and heading behavior; overriding them just to copy another library's defaults could change responsive layouts.

The console pages exercise the shared styles. Bare Button uses the outlined default; use `variant="filled"` for a primary action. Do not introduce an `antd` runtime import solely to reproduce its appearance.
