export default class RequireAllTests {
  tests = [];
  skippedSteps = [];

  onBegin(_config, suite) {
    this.tests = suite.allTests();
  }

  onStepEnd(test, _result, step) {
    if (step.annotations.some(annotation => annotation.type === 'skip')) {
      this.skippedSteps.push(`${test.title} › ${step.title}`);
    }
  }

  onEnd(result) {
    if (result.status !== 'passed') return;

    const skipped = this.tests.filter(test => test.outcome() === 'skipped');
    const incomplete = this.tests.filter(test =>
      test.expectedStatus !== 'passed' || test.results.length !== 1 || test.results[0]?.status !== 'passed'
    );

    console.log(`Chromium: ${this.tests.length - incomplete.length} passed, ${skipped.length} skipped, ${this.skippedSteps.length} skipped steps`);
    if (this.tests.length === 0 || incomplete.length > 0 || this.skippedSteps.length > 0) {
      console.error('Every discovered browser test and engine step must run and pass.');
      for (const test of incomplete) console.error(`  ${test.title}`);
      for (const step of this.skippedSteps) console.error(`  ${step}`);
      return { status: 'failed' };
    }
  }
}
