import type { MediaPickerLabels } from '@munlink/ui'
import { useLang } from './i18n'

/** MediaPicker wording in the resident's chosen language. */
export function usePickerLabels(): Partial<MediaPickerLabels> {
  const { t } = useLang()
  return {
    add: t('Add photos', 'Magdagdag ng larawan'),
    addOne: t('Add a photo', 'Magdagdag ng larawan'),
    drop: t('Tap to choose, or drag files here', 'I-tap para pumili, o i-drag dito ang file'),
    replace: t('Replace', 'Palitan'),
    remove: t('Remove', 'Alisin'),
    cover: t('Cover', 'Pabalat'),
    moveEarlier: t('Move earlier', 'Iusog pauna'),
    moveLater: t('Move later', 'Iusog pahuli'),
    preparing: t('Preparing...', 'Inihahanda...'),
    reorderHint: t('The first photo is the cover. Drag or use the arrows to reorder.', 'Ang unang larawan ang pabalat. I-drag o gamitin ang mga arrow para ayusin.'),
    tooLarge: (name, mb) => t(`${name} is larger than ${mb} MB.`, `Lampas ${mb} MB ang ${name}.`),
    wrongType: (name) => t(`${name} is not a supported file type.`, `Hindi tinatanggap ang uri ng file na ${name}.`),
    limit: (max) => t(`You can add up to ${max}.`, `Hanggang ${max} lang ang maidadagdag.`),
    count: (n, max) => t(`${n} of ${max}`, `${n} sa ${max}`),
  }
}
