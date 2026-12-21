import type {
  EvaluationReport,
  TestingData,
} from '@qualweb/core/evaluation';
import {
  ModuleType,
  ExecutableModuleContext,
} from '@qualweb/core/evaluation';
import type { TranslationOptions } from '@qualweb/locale';
import type { QualwebPage } from '@qualweb/core/lib';
import type { WCAGOptions } from './WcagTechniquesRunner';

export class WCAGTechniquesModule extends ExecutableModuleContext {
  public readonly name = ModuleType.WCAG_TECHNIQUES;

  public constructor(options: WCAGOptions = {}) {
    super(options);
  }

  protected getModulePackage(): string {
    return '@qualweb/wcag-techniques';
  }

  protected runModule(
    page: QualwebPage,
    options: WCAGOptions,
    translate: TranslationOptions,
    data: TestingData
  ): Promise<EvaluationReport> {
    return page.evaluate(
      (data: TestingData, options: WCAGOptions, translate: TranslationOptions) => {
        //@ts-expect-error The package exists inside the context of the WebPage
        return new WCAGTechniquesRunner(options, translate).test(data).getReport();
      },
      data,
      options,
      translate
    );
  }
}
