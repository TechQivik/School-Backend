// School Website Builder – catalogue shared by the API (validation, defaults) and sent to the website / app editors.
// A template = theme + header / footer / menu styles + starter pages. A page = list of sections; a section = one component in one style.
// New components, styles or templates are added here only (no database change).

export const FONTS = ['Inter', 'Poppins', 'Montserrat', 'Nunito', 'Open Sans', 'Lato', 'Merriweather', 'Playfair Display', 'Lora', 'Roboto Slab', 'Baloo 2', 'Raleway'];
export const HEADER_STYLES = [['classic', 'Classic – logo left, menu right'], ['centered', 'Centred logo, menu below'], ['topbar', 'Contact top bar + classic'], ['transparent', 'Transparent over the banner'], ['minimal', 'Minimal with menu button'], ['split', 'Split menu around the logo']];
export const FOOTER_STYLES = [['columns', 'Four columns'], ['simple', 'Simple one line'], ['dark', 'Dark wide with map'], ['centered', 'Centred with social icons'], ['cta', 'Admission call-to-action + columns']];
export const MENU_STYLES = [['underline', 'Underline'], ['pills', 'Pills'], ['bar', 'Solid colour bar'], ['caps', 'Small capitals']];
export const LAYOUTS = [['FULL', 'Full width'], ['SIDEBAR_RIGHT', 'Content + right sidebar'], ['SIDEBAR_LEFT', 'Left sidebar + content']];
export const ANIMATIONS = [['none', 'None'], ['fade-up', 'Fade up'], ['fade', 'Fade in'], ['zoom', 'Zoom in'], ['slide-left', 'Slide from right'], ['slide-right', 'Slide from left'], ['flip', 'Flip (premium)']];
export const PREMIUM_ANIMATIONS = ['flip'];

// Each component: styles [code, name, premium?], fields the editor shows (content / settings), default content.
// Field types: text, textarea, image, link, number, toggle, select, color, list (items with sub-fields), source.
const img = (q) => `https://images.unsplash.com/${q}?auto=format&fit=crop&w=1600&q=70`;
export const SAMPLE_IMAGES = {
  campus: img('photo-1580582932707-520aed937b7b'), classroom: img('photo-1509062522246-3755977927d7'), kids: img('photo-1503676260728-1c00da094a0b'),
  library: img('photo-1521587760476-6c12a4b040da'), lab: img('photo-1532094349884-543bc11b234d'), sports: img('photo-1546519638-68e109498ffc'),
  art: img('photo-1513364776144-60967b0f800f'), music: img('photo-1511379938547-c1f69419868d'), graduation: img('photo-1523050854058-8df90110c9f1'),
  teacher: img('photo-1544717305-2782549b5136'), bus: img('photo-1557223562-6c77ef16210f'), playground: img('photo-1596464716127-f2a82984de30'),
};
const S = SAMPLE_IMAGES;
const linkF = (k, l) => [k, l, 'link'];

export const COMPONENTS = {
  BANNER: { name: 'Banner / hero', group: 'Top of page', styles: [['hero-center', 'Centred hero'], ['hero-left', 'Text on the left'], ['split', 'Image + text side by side'], ['boxed', 'Boxed card over image'], ['video-bg', 'Video background', true]],
    fields: [['title', 'Heading', 'text'], ['subtitle', 'Sub-heading', 'textarea'], ['image', 'Background image', 'image'], ['videoUrl', 'Video (YouTube / MP4 link, video style only)', 'text'], ['buttonLabel', 'Button text', 'text'], linkF('buttonLink', 'Button link'), ['button2Label', 'Second button text', 'text'], linkF('button2Link', 'Second button link')],
    settings: [['height', 'Height', 'select', [['md', 'Medium'], ['lg', 'Large'], ['full', 'Full screen']]], ['overlay', 'Dark overlay %', 'number']],
    defaults: { title: 'Welcome to our school', subtitle: 'Nurturing curious minds since 1995', image: S.campus, buttonLabel: 'Apply for admission', buttonLink: '/admissions', button2Label: 'Take a tour', button2Link: '/gallery' }, defaultSettings: { height: 'lg', overlay: 45 } },
  SLIDER: { name: 'Slider', group: 'Top of page', styles: [['fade', 'Fade'], ['slide', 'Slide'], ['zoom', 'Zoom (Ken Burns)', true], ['cards', 'Card slider']],
    fields: [['slides', 'Slides', 'list', [['image', 'Image', 'image'], ['title', 'Heading', 'text'], ['subtitle', 'Text', 'textarea'], ['buttonLabel', 'Button text', 'text'], linkF('buttonLink', 'Button link')]]],
    settings: [['autoplay', 'Autoplay', 'toggle'], ['interval', 'Seconds per slide', 'number'], ['textPosition', 'Text position', 'select', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]], ['height', 'Height', 'select', [['md', 'Medium'], ['lg', 'Large'], ['full', 'Full screen']]]],
    defaults: { slides: [{ image: S.campus, title: 'Admissions open 2027-28', subtitle: 'LKG to Class 12', buttonLabel: 'Apply now', buttonLink: '/admissions' }, { image: S.lab, title: 'Hands-on science', subtitle: 'Modern labs for every student' }, { image: S.sports, title: 'Sports for all', subtitle: 'Cricket, football, athletics and more' }] }, defaultSettings: { autoplay: true, interval: 5, textPosition: 'left', height: 'lg' } },
  TEXT: { name: 'Text & image', group: 'Content', styles: [['text-only', 'Text only'], ['image-left', 'Image left'], ['image-right', 'Image right'], ['columns', 'Two columns of text']],
    fields: [['eyebrow', 'Small label above heading', 'text'], ['title', 'Heading', 'text'], ['text', 'Text (new line = new paragraph)', 'textarea'], ['text2', 'Second column text (columns style)', 'textarea'], ['image', 'Image', 'image'], ['buttonLabel', 'Button text', 'text'], linkF('buttonLink', 'Button link')],
    settings: [['align', 'Text align', 'select', [['left', 'Left'], ['center', 'Centre']]]],
    defaults: { eyebrow: 'About us', title: 'A school where every child shines', text: 'We combine strong academics with sports, arts and values.\nOur experienced teachers know every child by name.', image: S.classroom, buttonLabel: 'Read more', buttonLink: '/about-us' }, defaultSettings: { align: 'left' } },
  FEATURES: { name: 'Facilities / features', group: 'Content', styles: [['cards', 'Cards'], ['icons', 'Icons in a row'], ['image-cards', 'Image cards']],
    fields: [['title', 'Heading', 'text'], ['subtitle', 'Sub-heading', 'textarea'], ['items', 'Items', 'list', [['icon', 'Icon (emoji)', 'text'], ['image', 'Image (image cards)', 'image'], ['title', 'Title', 'text'], ['text', 'Text', 'textarea']]]],
    settings: [['columns', 'Columns', 'select', [['2', '2'], ['3', '3'], ['4', '4']]]],
    defaults: { title: 'Our facilities', subtitle: 'Everything your child needs to learn and grow', items: [{ icon: '🔬', image: S.lab, title: 'Science labs', text: 'Physics, chemistry and biology labs.' }, { icon: '📚', image: S.library, title: 'Library', text: 'Over 10,000 books and e-learning.' }, { icon: '⚽', image: S.sports, title: 'Sports', text: 'Playground, indoor games and coaching.' }, { icon: '🚌', image: S.bus, title: 'Transport', text: 'GPS-tracked school buses.' }] }, defaultSettings: { columns: '4' } },
  PORTFOLIO: { name: 'Portfolio', group: 'Media', styles: [['grid', 'Grid'], ['cards', 'Cards with text'], ['filter', 'With category filter'], ['masonry', 'Masonry', true]],
    fields: [['title', 'Heading', 'text'], ['items', 'Items', 'list', [['image', 'Image', 'image'], ['title', 'Title', 'text'], ['category', 'Category', 'text'], ['text', 'Text', 'textarea'], linkF('link', 'Link')]]],
    settings: [['columns', 'Columns', 'select', [['2', '2'], ['3', '3'], ['4', '4']]]],
    defaults: { title: 'Student achievements', items: [{ image: S.art, title: 'Art exhibition', category: 'Arts' }, { image: S.music, title: 'Annual music day', category: 'Music' }, { image: S.sports, title: 'District athletics', category: 'Sports' }, { image: S.lab, title: 'Science fair winners', category: 'Science' }] }, defaultSettings: { columns: '4' } },
  CAROUSEL: { name: 'Carousel', group: 'Media', styles: [['cards', 'Cards'], ['logos', 'Logo strip'], ['centered', 'Centre focus', true], ['ticker', 'Auto-scroll ticker']],
    fields: [['title', 'Heading', 'text'], ['items', 'Items', 'list', [['image', 'Image', 'image'], ['title', 'Title', 'text'], ['text', 'Text', 'textarea'], linkF('link', 'Link')]]],
    settings: [['perView', 'Items visible', 'select', [['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]], ['autoplay', 'Autoplay', 'toggle'], ['direction', 'Direction', 'select', [['left', 'Right to left'], ['right', 'Left to right']]]],
    defaults: { title: 'Life at school', items: [{ image: S.kids, title: 'Pre-primary' }, { image: S.classroom, title: 'Smart classrooms' }, { image: S.library, title: 'Reading time' }, { image: S.playground, title: 'Play area' }, { image: S.art, title: 'Art club' }] }, defaultSettings: { perView: '3', autoplay: true, direction: 'left' } },
  GALLERY: { name: 'Gallery', group: 'Media', styles: [['grid', 'Grid'], ['masonry', 'Masonry'], ['justified', 'Justified rows', true], ['albums', 'Albums from events']],
    fields: [['title', 'Heading', 'text'], ['source', 'Photos from', 'select', [['MANUAL', 'Images below'], ['EVENTS', 'Events & gallery (ERP)']]], ['images', 'Images', 'list', [['image', 'Image', 'image'], ['caption', 'Caption', 'text']]]],
    settings: [['columns', 'Columns', 'select', [['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]], ['limit', 'Max photos', 'number']],
    defaults: { title: 'Photo gallery', source: 'MANUAL', images: [S.kids, S.classroom, S.library, S.lab, S.sports, S.art, S.music, S.graduation].map((image) => ({ image })) }, defaultSettings: { columns: '4', limit: 12 } },
  VIDEO: { name: 'Video', group: 'Media', styles: [['embed', 'Video'], ['split', 'Video + text']],
    fields: [['title', 'Heading', 'text'], ['text', 'Text', 'textarea'], ['url', 'YouTube link', 'text']], settings: [],
    defaults: { title: 'Take a virtual tour', text: 'See our campus, classrooms and activities.', url: '' }, defaultSettings: {} },
  COUNTERS: { name: 'Counters', group: 'Content', styles: [['plain', 'Numbers'], ['cards', 'Cards with icons'], ['circles', 'Circles']],
    fields: [['title', 'Heading', 'text'], ['items', 'Counters', 'list', [['icon', 'Icon (emoji)', 'text'], ['value', 'Number', 'number'], ['suffix', 'After number (+, %)', 'text'], ['label', 'Label', 'text']]]],
    settings: [['animate', 'Count-up animation', 'toggle']],
    defaults: { title: 'Our school in numbers', items: [{ icon: '🎓', value: 1200, suffix: '+', label: 'Students' }, { icon: '👩‍🏫', value: 80, suffix: '+', label: 'Teachers' }, { icon: '🏆', value: 150, suffix: '+', label: 'Awards' }, { icon: '📅', value: 30, suffix: '', label: 'Years of excellence' }] }, defaultSettings: { animate: true } },
  TESTIMONIALS: { name: 'Testimonials', group: 'Content', styles: [['cards', 'Cards'], ['slider', 'Single quote slider'], ['wall', 'Quote wall', true]],
    fields: [['title', 'Heading', 'text'], ['items', 'Testimonials', 'list', [['name', 'Name', 'text'], ['role', 'Role (e.g. Parent of Class 5)', 'text'], ['text', 'What they said', 'textarea'], ['image', 'Photo', 'image'], ['rating', 'Stars (1-5)', 'number']]]],
    settings: [['autoplay', 'Autoplay (slider)', 'toggle']],
    defaults: { title: 'What parents say', items: [{ name: 'Priya R.', role: 'Parent, Class 3', text: 'Teachers are caring and the school keeps us updated every day.', rating: 5 }, { name: 'Arun K.', role: 'Parent, Class 8', text: 'Great balance of studies, sports and activities.', rating: 5 }, { name: 'Meena S.', role: 'Alumni 2020', text: 'The school gave me confidence for college and life.', rating: 5 }] }, defaultSettings: { autoplay: true } },
  NEWS_EVENTS: { name: 'News & events', group: 'School', styles: [['cards', 'Cards'], ['list', 'List with dates'], ['timeline', 'Timeline'], ['featured', 'Featured + list', true]],
    fields: [['title', 'Heading', 'text'], ['source', 'Show', 'select', [['EVENTS', 'Events & holidays from ERP'], ['MANUAL', 'Items below'], ['BOTH', 'Both']]], ['items', 'News items', 'list', [['date', 'Date', 'text'], ['title', 'Title', 'text'], ['text', 'Text', 'textarea'], ['image', 'Image', 'image'], linkF('link', 'Link')]]],
    settings: [['show', 'ERP events', 'select', [['upcoming', 'Upcoming'], ['recent', 'Recent'], ['all', 'Upcoming and recent']]], ['limit', 'How many', 'number']],
    defaults: { title: 'News & events', source: 'BOTH', items: [{ date: '', title: 'Annual day celebrations', text: 'Join us for music, dance and drama by our students.', image: S.music }] }, defaultSettings: { show: 'all', limit: 6 } },
  FACULTY: { name: 'Faculty', group: 'School', styles: [['grid', 'Grid cards'], ['list', 'List'], ['carousel', 'Carousel', true]],
    fields: [['title', 'Heading', 'text'], ['source', 'Staff from', 'select', [['STAFF', 'Staff marked "Show on website" (ERP)'], ['MANUAL', 'Profiles below']]], ['items', 'Profiles', 'list', [['image', 'Photo', 'image'], ['name', 'Name', 'text'], ['role', 'Role / subject', 'text'], ['text', 'Qualification', 'text']]]],
    settings: [['columns', 'Columns', 'select', [['3', '3'], ['4', '4']]]],
    defaults: { title: 'Our teachers', source: 'STAFF', items: [{ image: S.teacher, name: 'Mrs. Lakshmi Devi', role: 'Principal', text: 'M.Sc., M.Ed.' }] }, defaultSettings: { columns: '4' } },
  ADMISSION: { name: 'Admissions', group: 'School', styles: [['cta-banner', 'Call-to-action banner'], ['form', 'Enquiry form'], ['split', 'Text + enquiry form']],
    fields: [['title', 'Heading', 'text'], ['text', 'Text', 'textarea'], ['buttonLabel', 'Button text', 'text'], ['useOnlineForm', 'Button opens our online admission form', 'toggle'], ['classes', 'Classes in the form (one per line)', 'textarea'], ['image', 'Image (split style)', 'image']], settings: [],
    defaults: { title: 'Admissions open for 2027-28', text: 'Limited seats from LKG to Class 11. Enquire today and our team will call you back.', buttonLabel: 'Apply online', useOnlineForm: true, classes: 'LKG\nUKG\nClass 1\nClass 6\nClass 11', image: S.kids }, defaultSettings: {} },
  CONTACT: { name: 'Contact', group: 'School', styles: [['form-map', 'Form + map'], ['cards', 'Contact cards'], ['form', 'Simple form'], ['details', 'Details + map']],
    fields: [['title', 'Heading', 'text'], ['text', 'Text', 'textarea'], ['showForm', 'Show contact form', 'toggle']], settings: [],
    defaults: { title: 'Contact us', text: 'We would love to hear from you.', showForm: true }, defaultSettings: {} },
  MAP: { name: 'Map', group: 'School', styles: [['full', 'Full-width map'], ['card', 'Map + address card'], ['split', 'Address + map side by side']],
    fields: [['title', 'Heading', 'text'], ['query', 'Location (blank = school address)', 'text']],
    settings: [['mapType', 'Map type', 'select', [['m', 'Map'], ['k', 'Satellite'], ['h', 'Hybrid']]], ['zoom', 'Zoom (10-20)', 'number']],
    defaults: { title: 'Find us', query: '' }, defaultSettings: { mapType: 'm', zoom: 15 } },
  FAQ: { name: 'FAQ', group: 'Content', styles: [['accordion', 'Accordion'], ['two-column', 'Two columns']],
    fields: [['title', 'Heading', 'text'], ['items', 'Questions', 'list', [['q', 'Question', 'text'], ['a', 'Answer', 'textarea']]]], settings: [],
    defaults: { title: 'Frequently asked questions', items: [{ q: 'What is the admission age for LKG?', a: 'Children who are 3.5 years old by 1 June can join LKG.' }, { q: 'Is school transport available?', a: 'Yes, GPS-tracked buses cover most areas of the city.' }] }, defaultSettings: {} },
  DOCUMENTS: { name: 'Documents / downloads', group: 'Content', styles: [['list', 'List'], ['cards', 'Cards']],
    fields: [['title', 'Heading', 'text'], ['items', 'Documents', 'list', [['title', 'Title', 'text'], ['file', 'File (PDF)', 'image'], ['text', 'Note', 'text']]]], settings: [],
    defaults: { title: 'Downloads', items: [{ title: 'Fee structure 2027-28', file: '', text: 'PDF' }] }, defaultSettings: {} },
  LINKS: { name: 'Quick links (sidebar)', group: 'Content', styles: [['list', 'List'], ['buttons', 'Buttons']],
    fields: [['title', 'Heading', 'text'], ['items', 'Links', 'list', [['label', 'Label', 'text'], linkF('link', 'Link')]]], settings: [],
    defaults: { title: 'Quick links', items: [{ label: 'Admissions', link: '/admissions' }, { label: 'Fee payment', link: '/contact-us' }] }, defaultSettings: {} },
};

const sec = (component, style, content = {}, extra = {}) => ({ component, style, content: { ...COMPONENTS[component].defaults, ...content }, settings: { ...COMPONENTS[component].defaultSettings }, design: { animation: 'fade-up', paddingY: 'md', ...(extra.design || {}) } });

// Home page recipes (different order and styles per template).
const HOME = {
  classic: () => [sec('SLIDER', 'fade'), sec('TEXT', 'image-right'), sec('FEATURES', 'cards'), sec('COUNTERS', 'plain', {}, { design: { background: 'primary' } }), sec('NEWS_EVENTS', 'cards'), sec('TESTIMONIALS', 'cards'), sec('ADMISSION', 'cta-banner', {}, { design: { background: 'accent' } })],
  modern: () => [sec('BANNER', 'hero-left'), sec('COUNTERS', 'cards'), sec('TEXT', 'image-left'), sec('FEATURES', 'image-cards'), sec('GALLERY', 'masonry'), sec('TESTIMONIALS', 'slider', {}, { design: { background: 'soft' } }), sec('ADMISSION', 'split')],
  playful: () => [sec('BANNER', 'split', { title: 'Where little learners grow big dreams', image: S.kids }), sec('FEATURES', 'icons'), sec('CAROUSEL', 'cards'), sec('TEXT', 'image-right', { image: S.playground }), sec('TESTIMONIALS', 'cards', {}, { design: { background: 'soft' } }), sec('ADMISSION', 'form')],
  elegant: () => [sec('BANNER', 'hero-center'), sec('TEXT', 'columns', { title: 'A tradition of excellence' }), sec('FEATURES', 'cards'), sec('FACULTY', 'grid'), sec('NEWS_EVENTS', 'list'), sec('ADMISSION', 'cta-banner', {}, { design: { background: 'primary' } })],
  bold: () => [sec('SLIDER', 'slide'), sec('FEATURES', 'icons', {}, { design: { background: 'primary' } }), sec('PORTFOLIO', 'cards'), sec('COUNTERS', 'circles'), sec('NEWS_EVENTS', 'timeline'), sec('ADMISSION', 'split')],
  minimal: () => [sec('BANNER', 'boxed'), sec('TEXT', 'text-only', {}, { design: { paddingY: 'lg' } }), sec('FEATURES', 'cards'), sec('GALLERY', 'grid'), sec('CONTACT', 'cards')],
};
const STD_PAGES = () => [
  { title: 'About us', slug: 'about-us', layout: 'FULL', sections: [sec('BANNER', 'hero-center', { title: 'About us', subtitle: 'Our story, vision and values', image: S.campus, buttonLabel: '', button2Label: '' }, { design: { animation: 'fade' } }), sec('TEXT', 'image-right', { eyebrow: 'Our vision', title: 'Learning for life' }), sec('TEXT', 'image-left', { eyebrow: 'Principal\'s message', title: 'Dear parents', image: S.teacher }), sec('COUNTERS', 'plain')] },
  { title: 'Academics', slug: 'academics', layout: 'SIDEBAR_RIGHT', sections: [sec('TEXT', 'text-only', { eyebrow: 'Academics', title: 'Curriculum from LKG to Class 12', text: 'We follow the board curriculum with activity-based learning in primary classes.\nSmart classrooms, regular assessments and remedial support help every child progress.' }), sec('FEATURES', 'cards', { title: 'Stages of learning', items: [{ icon: '🧸', title: 'Pre-primary', text: 'LKG and UKG – play-way learning.' }, { icon: '✏️', title: 'Primary', text: 'Class 1 to 5 – strong foundations.' }, { icon: '🔭', title: 'Middle', text: 'Class 6 to 8 – exploring subjects.' }, { icon: '🎓', title: 'Secondary', text: 'Class 9 to 12 – board exam focus.' }] })], sidebar: [sec('LINKS', 'list'), sec('NEWS_EVENTS', 'list', { title: 'Upcoming', source: 'EVENTS' })] },
  { title: 'Admissions', slug: 'admissions', layout: 'FULL', sections: [sec('BANNER', 'hero-center', { title: 'Admissions 2027-28', subtitle: 'Join our school family', image: S.kids, buttonLabel: '', button2Label: '' }), sec('TEXT', 'text-only', { eyebrow: 'How to apply', title: 'Simple admission process', text: '1. Fill the online enquiry or application form.\n2. Visit the school and meet our team.\n3. Submit documents and complete admission.' }), sec('ADMISSION', 'split'), sec('FAQ', 'accordion')] },
  { title: 'Facilities', slug: 'facilities', layout: 'FULL', sections: [sec('FEATURES', 'image-cards', { title: 'Facilities' }), sec('CAROUSEL', 'cards')] },
  { title: 'Gallery', slug: 'gallery', layout: 'FULL', sections: [sec('GALLERY', 'masonry', { source: 'EVENTS' }), sec('VIDEO', 'split')] },
  { title: 'News & events', slug: 'news-events', layout: 'FULL', sections: [sec('NEWS_EVENTS', 'cards', { source: 'BOTH' })] },
  { title: 'Faculty', slug: 'faculty', layout: 'FULL', sections: [sec('FACULTY', 'grid')] },
  { title: 'Contact us', slug: 'contact-us', layout: 'FULL', sections: [sec('CONTACT', 'form-map'), sec('MAP', 'full')] },
];

const T = (code, name, tier, recipe, theme, header, footer, menu, about) => ({ code, name, tier, recipe, theme, header, footer, menu, about });
export const TEMPLATES = [
  T('classic-heritage', 'Classic Heritage', 'FREE', 'classic', { primary: '#7a1f2b', secondary: '#1f2937', accent: '#c9a227', bg: '#fffdf8', text: '#1f2937', font: 'Lora', headingFont: 'Playfair Display', radius: 6 }, 'topbar', 'columns', 'caps', 'Traditional maroon and gold for established schools'),
  T('modern-campus', 'Modern Campus', 'FREE', 'modern', { primary: '#1447e6', secondary: '#0f172a', accent: '#f59e0b', bg: '#ffffff', text: '#0f172a', font: 'Inter', headingFont: 'Poppins', radius: 14 }, 'classic', 'dark', 'underline', 'Clean blue design for modern CBSE / ICSE schools'),
  T('little-steps', 'Little Steps', 'FREE', 'playful', { primary: '#ef4f7a', secondary: '#3b2a63', accent: '#ffc83d', bg: '#fffaf3', text: '#3b2a63', font: 'Nunito', headingFont: 'Baloo 2', radius: 22 }, 'centered', 'centered', 'pills', 'Bright and friendly for pre-primary and play schools'),
  T('global-international', 'Global International', 'PREMIUM', 'elegant', { primary: '#0b2545', secondary: '#13315c', accent: '#8da9c4', bg: '#f7f9fc', text: '#0b2545', font: 'Open Sans', headingFont: 'Montserrat', radius: 4 }, 'transparent', 'cta', 'caps', 'Premium navy look for international schools'),
  T('science-spark', 'Science Spark', 'FREE', 'bold', { primary: '#0f766e', secondary: '#042f2e', accent: '#f97316', bg: '#ffffff', text: '#042f2e', font: 'Inter', headingFont: 'Montserrat', radius: 10 }, 'classic', 'columns', 'bar', 'Teal and orange for STEM-focused schools'),
  T('green-valley', 'Green Valley', 'FREE', 'modern', { primary: '#15803d', secondary: '#14532d', accent: '#eab308', bg: '#f8fdf8', text: '#14532d', font: 'Lato', headingFont: 'Raleway', radius: 12 }, 'topbar', 'dark', 'underline', 'Fresh green for schools with large campuses'),
  T('royal-crest', 'Royal Crest', 'PREMIUM', 'elegant', { primary: '#3b0764', secondary: '#1e1b4b', accent: '#d4af37', bg: '#fdfcff', text: '#1e1b4b', font: 'Lora', headingFont: 'Playfair Display', radius: 2 }, 'split', 'cta', 'caps', 'Royal purple and gold, premium residential feel'),
  T('minimal-white', 'Minimal White', 'FREE', 'minimal', { primary: '#111827', secondary: '#374151', accent: '#2563eb', bg: '#ffffff', text: '#111827', font: 'Inter', headingFont: 'Inter', radius: 8 }, 'minimal', 'simple', 'underline', 'Simple black and white, lets photos speak'),
  T('bold-colours', 'Bold Colours', 'PREMIUM', 'bold', { primary: '#dc2626', secondary: '#1e3a8a', accent: '#facc15', bg: '#ffffff', text: '#111827', font: 'Poppins', headingFont: 'Poppins', radius: 16 }, 'classic', 'centered', 'pills', 'Energetic red, blue and yellow'),
  T('cbse-academy', 'CBSE Academy', 'FREE', 'classic', { primary: '#1e40af', secondary: '#172554', accent: '#ef4444', bg: '#ffffff', text: '#172554', font: 'Open Sans', headingFont: 'Roboto Slab', radius: 6 }, 'topbar', 'columns', 'bar', 'Academic blue with notice-board style news'),
  T('arts-culture', 'Arts & Culture', 'PREMIUM', 'playful', { primary: '#9333ea', secondary: '#4a044e', accent: '#fb923c', bg: '#fffbfe', text: '#3b0764', font: 'Nunito', headingFont: 'Playfair Display', radius: 18 }, 'centered', 'centered', 'pills', 'Creative purple and orange for arts-focused schools'),
  T('residential-hills', 'Residential Hills', 'PREMIUM', 'modern', { primary: '#374151', secondary: '#1f2937', accent: '#10b981', bg: '#fafaf9', text: '#1f2937', font: 'Lato', headingFont: 'Merriweather', radius: 8 }, 'transparent', 'dark', 'underline', 'Calm stone and green for boarding schools'),
];
export const templateByCode = (code) => TEMPLATES.find((t) => t.code === code);

/** Starter pages for a template (home first). */
export function starterPages(tpl) {
  const home = { title: 'Home', slug: 'home', isHome: true, layout: 'FULL', sections: HOME[tpl.recipe]() };
  return [home, ...STD_PAGES()];
}
export const DEFAULT_MENU = (pages) => pages.map((p) => ({ label: p.title, type: 'PAGE', slug: p.slug, children: [] }));

export const WEBSITE_DEFAULT_PRICING = { currency: 'INR', staticYearly: 6000, dynamicSetup: 10000, dynamicYearly: 12000, includedPages: 10, extraPagePack: 5, extraPagePackPrice: 2500, premiumTemplate: 5000, premiumComponents: 4000, staticPages: 6 };
