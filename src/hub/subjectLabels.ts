import { t } from './i18n';

export function designOperation(id?: string | null) {
  switch (id) {
    case 'new': return t('quick.newDesign');
    case 'fresh': return t('quick.freshDesign');
    case 'modify': return t('quick.modifyDesign');
    case 'inspect': return t('quick.inspect');
    case 'inspect-with-correction': return t('quick.inspectCorrect');
  }
}

export function languageOperation(id?: string | null) {
  switch (id) {
    case 'new': return t('language.new');
    case 'fresh': return t('language.fresh');
    case 'modify': return t('language.modify');
    case 'copy': return t('language.copy');
    case 'rename': return t('language.rename');
  }
}
