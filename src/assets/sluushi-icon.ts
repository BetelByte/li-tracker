// Import complete PNG data URLs. These work from both HTTP and blob modules,
// without another asset route or a WebP decoder.
import portrait from './sluushi.png' with { type: 'dataurl' }
import tabIcon from './sluushi-tab.png' with { type: 'dataurl' }

export { portrait as default, tabIcon }
