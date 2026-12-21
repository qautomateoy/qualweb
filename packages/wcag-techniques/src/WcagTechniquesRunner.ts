import { ModuleTranslator } from '@qualweb/core/locale';
import { EvaluationModuleDefinition, ModuleOptions, ModuleReport, ModuleType } from '@qualweb/core/evaluation';
import { WCAGTechniquesTester } from './lib/WCAGTechniquesTester.object';
import { TranslationOptions } from '@qualweb/locale';

export type WCAGOptions = ModuleOptions & { wcagVersion?: '2.1' | '2.2'; wcag22Only?: boolean };

export class WCAGTechniquesRunner extends EvaluationModuleDefinition<WCAGTechniquesTester> {
  public static readonly supportsWCAG22 = true;
  protected readonly translator = new ModuleTranslator(this.type, this.translate);

  public constructor(moduleOptions: WCAGOptions, translationOptions: TranslationOptions) {
    const moduleType = ModuleType.WCAG_TECHNIQUES;
    const report = new ModuleReport(moduleType);
    const tester = new WCAGTechniquesTester(report);

    super(
      moduleType,
      moduleOptions,
      translationOptions,
      report,
      tester,
    );

    this.translator = new ModuleTranslator(this.type, this.translate);
    this.tester.init(this.translator, moduleOptions);
    this.configure(moduleOptions);
  }
}
