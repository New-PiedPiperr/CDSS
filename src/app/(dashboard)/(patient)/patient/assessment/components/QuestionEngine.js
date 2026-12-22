'use client';

import { useState, useEffect, useCallback } from 'react';
import useAssessmentStore from '@/store/assessmentStore';
import { useScrollToTop } from '@/hooks/useScrollToTop';
import { Card, CardContent, Button } from '@/components/ui';
import {
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  SkipForward,
  Check,
} from 'lucide-react';
import {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
  getAssessmentSummary,
  previousQuestion,
} from '@/lib/branching-assessment-engine';

/**
 * QUESTION ENGINE COMPONENT (V2 - Dynamic Branching)
 * ===================================================
 * Implements the dynamic branching question flow using JSON rules.
 *
 * KEY IMPROVEMENTS FROM V1:
 * 1. Questions are resolved dynamically - never preloaded/pre-rendered
 * 2. Ruled-out conditions skip ALL their questions immediately
 * 3. Branching logic: answers can jump to specific questions
 * 4. Real-time progress shows remaining questions (not total)
 * 5. Shows ruled-out conditions for transparency
 *
 * BEHAVIOR:
 * 1. Loads region-specific JSON rules on mount
 * 2. Initializes the branching assessment engine
 * 3. Presents ONE question at a time
 * 4. Click answer → processes → shows next valid question
 * 5. Skips questions for ruled-out conditions
 * 6. Moves to summary when all relevant questions answered
 *
 * TRACEABILITY:
 * All answers recorded with timestamps, effects, and condition context.
 */
export default function QuestionEngine() {
  const {
    selectedRegion,
    engineState,
    initializeEngine: storeInitEngine,
    updateEngineState,
    completeQuestions,
    biodata,
  } = useAssessmentStore();

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  // Set when an answer triggers an emergency termination (e.g. suspected septic arthritis).
  const [emergencyState, setEmergencyState] = useState(null);
  const [redFlagState, setRedFlagState] = useState(null); // {message, nextState}

  // One question is shown at a time; advancing swaps the card content in place.
  // Scroll back to the top so each question starts at the top of the viewport.
  useScrollToTop(currentQuestion?.id ?? emergencyState);

  /**
   * LOAD REGION RULES & INITIALIZE ENGINE
   */
  useEffect(() => {
    const loadRules = async () => {
      if (!selectedRegion) {
        setLoadError('No region selected');
        setIsLoading(false);
        return;
      }

      try {
        const regionName =
          selectedRegion.charAt(0).toUpperCase() + selectedRegion.slice(1);
        const response = await fetch(`/rules/${regionName} Region.json`);

        if (!response.ok) {
          throw new Error(`Rules not found for region: ${selectedRegion}`);
        }

        const rulesJson = await response.json();

        // Initialize the V2 branching engine, passing patient biodata so that
        // demographic gating (age/sex entry_criteria) is applied.
        const initialState = initializeEngine(rulesJson, biodata);
        storeInitEngine(initialState);

        // Get the first valid question
        const firstQuestion = getCurrentQuestion(initialState);
        setCurrentQuestion(firstQuestion);

        setIsLoading(false);
      } catch (error) {
        console.error('Error loading region rules:', error);
        setLoadError(error.message);
        setIsLoading(false);
      }
    };

    // Only load if we don't already have engine state
    if (!engineState) {
      loadRules();
    } else {
      let stateToUse = engineState;
      if (engineState.isComplete) {
        stateToUse = previousQuestion(engineState);
        updateEngineState(stateToUse);
      }

      const question = getCurrentQuestion(stateToUse);
      setCurrentQuestion(question);
      setIsLoading(false);
    }
  }, [selectedRegion, engineState, storeInitEngine, updateEngineState]);

  /**
   * HANDLE ANSWER CLICK - SEAMLESS FLOW WITH BRANCHING
   */
  const handleAnswerClick = useCallback(
    (answerValue) => {
      if (isProcessing || !currentQuestion || !engineState) {
        return;
      }

      setSelectedAnswer(answerValue);
      setIsProcessing(true);

      // Small delay for visual feedback
      setTimeout(() => {
        try {
          // Process through branching engine
          const newState = processAnswer(engineState, currentQuestion.id, answerValue);

          // Update store
          updateEngineState(newState);

          // Red-flag overlay: any red-flag answer stops the flow with an
          // urgent warning. Patient may continue anyway; flag stays recorded.
          if (newState.pendingRedFlag && !newState.isComplete) {
            setRedFlagState({ message: newState.pendingRedFlag.redFlagText, nextState: { ...newState, pendingRedFlag: null } });
            return;
          }

          // Emergency termination: an answer set terminateAssessment (e.g. suspected
          // septic arthritis). Surface a dedicated emergency screen rather than the
          // normal completion flow. The state is still saved/completed in the store.
          if (newState.isComplete && newState.completionReason === 'terminated_by_answer') {
            const flag = newState.redFlags[newState.redFlags.length - 1];
            if (flag?.redFlagText) {
              setEmergencyState({
                message: flag.redFlagText,
              });
              completeQuestions();
              return;
            }

            // No red flag attached: treat as a normal confirmed-diagnosis completion
            // so the patient can review the recorded assessment instead of seeing an
            // urgent-care emergency screen.
            completeQuestions();
            return;
          }

          // Red-option diagnosis: a red final-step answer confirmed a condition.
          // Complete to summary so the temporary diagnosis can be displayed.
          if (newState.isComplete && newState.completionReason === 'diagnosed_by_red_option') {
            completeQuestions();
            return;
          }

          // Get next valid question (with branching logic)
          const nextQuestion = getCurrentQuestion(newState);

          if (nextQuestion) {
            setCurrentQuestion(nextQuestion);
            setSelectedAnswer(
              nextQuestion.inputType === 'multiselect' || nextQuestion.inputType === 'checkbox'
                ? []
                : null
            );
          } else {
            // No more questions - complete assessment
            completeQuestions();
          }
        } catch (error) {
          console.error('Error processing answer:', error);
        } finally {
          setIsProcessing(false);
        }
      }, 150);
    },
    [isProcessing, currentQuestion, engineState, updateEngineState, completeQuestions]
  );

  /**
   * TOGGLE MULTI-SELECT ANSWER
   */
  const toggleMultiAnswer = useCallback((value) => {
    setSelectedAnswer((prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      if (arr.includes(value)) {
        return arr.filter((v) => v !== value);
      } else {
        return [...arr, value];
      }
    });
  }, []);

  /**
   * HANDLE BACK - Undo last answer
   */
  const handleBack = useCallback(() => {
    if (
      isProcessing ||
      !engineState ||
      (engineState.answeredQuestions?.length || 0) === 0
    ) {
      return;
    }

    try {
      const prevState = previousQuestion(engineState);
      updateEngineState(prevState);

      const prevQuestion = getCurrentQuestion(prevState);
      setCurrentQuestion(prevQuestion);
      setSelectedAnswer(
        prevQuestion?.inputType === 'multiselect' || prevQuestion?.inputType === 'checkbox'
          ? []
          : null
      );
    } catch (error) {
      console.error('Error going back:', error);
    }
  }, [isProcessing, engineState, updateEngineState]);

  /**
   * HANDLE SKIP - Skip current question
   */
  const handleSkip = useCallback(() => {
    if (isProcessing || !currentQuestion || !engineState) {
      return;
    }

    setIsProcessing(true);

    setTimeout(() => {
      try {
        const newState = processAnswer(engineState, currentQuestion.id, 'Skipped');
        updateEngineState(newState);

        const nextQuestion = getCurrentQuestion(newState);

        if (nextQuestion) {
          setCurrentQuestion(nextQuestion);
          setSelectedAnswer(null);
        } else {
          completeQuestions();
        }
      } catch (error) {
        console.error('Error skipping question:', error);
      } finally {
        setIsProcessing(false);
      }
    }, 150);
  }, [isProcessing, currentQuestion, engineState, updateEngineState, completeQuestions]);

  /**
   * KEYBOARD NAVIGATION (ArrowLeft, ArrowRight, Enter, 1-9)
   */
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ignore keyboard shortcuts if focus is inside an input/textarea
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          if (selectedAnswer && String(selectedAnswer).trim().length > 0) {
            handleAnswerClick(selectedAnswer);
          }
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (currentQuestion?.inputType === 'multiselect' || currentQuestion?.inputType === 'checkbox') {
          if (Array.isArray(selectedAnswer) && selectedAnswer.length > 0) {
            handleAnswerClick(selectedAnswer);
          } else {
            handleSkip();
          }
        } else if (selectedAnswer) {
          handleAnswerClick(selectedAnswer);
        } else {
          handleSkip();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (currentQuestion?.inputType === 'multiselect' || currentQuestion?.inputType === 'checkbox') {
          if (Array.isArray(selectedAnswer) && selectedAnswer.length > 0) {
            handleAnswerClick(selectedAnswer);
          }
        } else if (selectedAnswer) {
          handleAnswerClick(selectedAnswer);
        }
      } else if (e.key >= '1' && e.key <= '9') {
        const index = parseInt(e.key, 10) - 1;
        if (currentQuestion?.answers && currentQuestion.answers[index]) {
          e.preventDefault();
          const targetVal = currentQuestion.answers[index].value;
          if (currentQuestion.inputType === 'multiselect' || currentQuestion.inputType === 'checkbox') {
            toggleMultiAnswer(targetVal);
          } else {
            handleAnswerClick(targetVal);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentQuestion, selectedAnswer, handleAnswerClick, handleBack, handleSkip, toggleMultiAnswer]);

  // Emergency state — takes precedence over everything else.
  if (emergencyState) {
    return (
      <div className="mx-auto flex min-h-[400px] max-w-2xl items-center justify-center">
        <Card className="w-full border-2 border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30">
          <CardContent className="p-8 text-center">
            <AlertTriangle className="mx-auto h-14 w-14 text-red-600 dark:text-red-400" />
            <h2 className="mt-4 text-2xl font-black text-red-700 dark:text-red-300">
              Urgent: Seek Medical Care Now
            </h2>
            <p className="mt-3 text-base leading-relaxed font-medium text-red-800 dark:text-red-200">
              {emergencyState.message}
            </p>
            <p className="text-muted-foreground mt-6 text-sm">
              Your responses have been recorded and flagged as urgent for clinical review.
              Do not wait — contact emergency services or go to the nearest emergency
              department.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (redFlagState) {
    return (
      <div className="mx-auto flex min-h-[400px] max-w-2xl items-center justify-center" role="alertdialog" aria-label="Urgent warning">
        <Card className="w-full border-2 border-red-600 bg-red-600 text-white">
          <CardContent className="p-8 text-center">
            <AlertTriangle className="mx-auto h-14 w-14" />
            <h2 className="mt-4 text-2xl font-black">Urgent: get medical care now</h2>
            <p className="mt-3 text-base leading-relaxed font-medium">{redFlagState.message}</p>
            <p className="mt-4 text-sm opacity-90">This warning stays on your assessment record even if you continue.</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <Button size="lg" variant="outline" className="bg-transparent text-white border-white hover:bg-white/10"
                onClick={() => { const ns = redFlagState.nextState; setRedFlagState(null); updateEngineState(ns);
                  const nq = getCurrentQuestion(ns);
                  if (nq) { setCurrentQuestion(nq); setSelectedAnswer(null); } else completeQuestions(); }}>
                I understand, continue assessment
              </Button>
              <Button size="lg" className="bg-white text-red-700 hover:bg-red-50"
                onClick={() => { updateEngineState(redFlagState.nextState); setRedFlagState(null); completeQuestions(); }}>
                Finish now and seek care
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Loading state
  if (isLoading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <Loader2 className="text-primary mx-auto h-10 w-10 animate-spin" />
          <p className="text-muted-foreground mt-4 text-sm font-medium">
            Loading assessment questions...
          </p>
        </div>
      </div>
    );
  }

  // Error state
  if (loadError) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Card className="border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-900/20">
          <CardContent className="p-6 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-500" />
            <h3 className="mt-4 font-bold text-red-700 dark:text-red-400">
              Unable to Load Assessment
            </h3>
            <p className="text-muted-foreground mt-2 text-sm">{loadError}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // No question available
  if (!currentQuestion) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <CheckCircle2 className="text-primary mx-auto h-10 w-10" />
          <p className="text-muted-foreground mt-4 text-sm font-medium">
            Assessment questions complete. Proceeding to review...
          </p>
        </div>
      </div>
    );
  }

  // Calculate progress (dynamic based on remaining questions, not total)
  const answered = currentQuestion.answeredCount || 0;
  const remaining = currentQuestion.remainingEstimate || 0;
  const estimated = answered + remaining;
  const progress = estimated > 0 ? Math.round((answered / estimated) * 100) : 0;
  const ruledOutCount = currentQuestion.ruledOutCount || 0;
  const skippedCount = currentQuestion.skippedCount || 0;

  // Get ruled out conditions for display
  const ruledOutConditions = engineState?.ruledOutConditions
    ? Array.from(engineState.ruledOutConditions)
    : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Assessment Progress Header */}
      <div className="text-center">
        <h1 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">
          Assessment Progress
        </h1>
        <div className="mb-4 flex items-center justify-center gap-4 text-sm">
          <span className="text-muted-foreground font-medium">
            Question {answered + 1}
          </span>
          <span className="text-muted-foreground/30">•</span>
          <div className="h-2 max-w-[200px] flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="bg-primary h-full transition-all duration-500 ease-out"
              style={{ width: `${Math.min(progress, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Question Card */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-6">
          {/* Question Text */}
          <h2 className="mb-2 text-lg leading-relaxed font-semibold">
            {currentQuestion.question}
          </h2>
          {currentQuestion.help && (
            <p className="text-muted-foreground mb-6 text-sm">{currentQuestion.help}</p>
          )}
          {!currentQuestion.help && <div className="mb-4" />}

          {/* Answer Options */}
          <div className="space-y-3">
            {currentQuestion.answers.length > 0 ? (
              currentQuestion.inputType === 'multiselect' || currentQuestion.inputType === 'checkbox' ? (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground font-medium mb-1">Select all that apply:</p>
                  {currentQuestion.answers.map((answer, index) => {
                    const isChecked = Array.isArray(selectedAnswer) && selectedAnswer.includes(answer.value);
                    const answerEffects = answer.effects || {};
                    const optionColor = answerEffects.optionColor || null;
                    return (
                      <button
                        key={index}
                        type="button"
                        onClick={() => toggleMultiAnswer(answer.value)}
                        disabled={isProcessing}
                        className={`w-full rounded-xl border-2 p-4 text-left transition-all flex items-center justify-between ${
                          isChecked
                            ? 'border-primary bg-primary/10 scale-[0.99]'
                            : 'border-slate-200 hover:border-primary/50 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                        } ${isProcessing ? 'cursor-not-allowed opacity-50' : 'cursor-pointer active:scale-[0.99]'}`}
                      >
                        <span className="font-medium text-sm md:text-base">{answer.value}</span>
                        <div
                          className={`h-5 w-5 rounded-md border flex items-center justify-center transition-colors ${
                            isChecked
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isChecked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                  <Button
                    size="lg"
                    className="h-12 w-full mt-4 font-bold"
                    onClick={() => handleAnswerClick(selectedAnswer)}
                    disabled={!Array.isArray(selectedAnswer) || selectedAnswer.length === 0 || isProcessing}
                  >
                    {isProcessing ? (
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    ) : (
                      <>
                        Continue
                        <ChevronRight className="ml-2 h-5 w-5" />
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                currentQuestion.answers.map((answer, index) => {
                  const answerEffects = answer.effects || {};
                  const optionColor = answerEffects.optionColor || null;
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => handleAnswerClick(answer.value)}
                      disabled={isProcessing}
                      className={`w-full rounded-xl border-2 p-4 text-left transition-all ${
                        selectedAnswer === answer.value
                          ? 'border-primary bg-primary/10 scale-[0.98]'
                          : 'hover:border-primary/50 dark:hover:border-primary/50 border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                      } ${isProcessing ? 'cursor-not-allowed opacity-50' : 'cursor-pointer active:scale-[0.98]'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{answer.value}</span>
                        {selectedAnswer === answer.value && (
                          <CheckCircle2 className="text-primary h-5 w-5" />
                        )}
                      </div>
                    </button>
                  );
                })
              )
            ) : (
              /* Open-ended Question: Show Text Area */
              <div className="space-y-4">
                <textarea
                  className="ring-primary/20 min-h-[120px] w-full rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium transition-all outline-none focus:ring-2 dark:border-slate-800 dark:bg-slate-900"
                  placeholder="Please describe here..."
                  value={selectedAnswer || ''}
                  onChange={(e) => setSelectedAnswer(e.target.value)}
                  disabled={isProcessing}
                />
                <Button
                  size="lg"
                  className="h-14 w-full text-lg font-bold"
                  onClick={() => handleAnswerClick(selectedAnswer)}
                  disabled={
                    !selectedAnswer || selectedAnswer.trim().length === 0 || isProcessing
                  }
                >
                  {isProcessing ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      Continue
                      <ChevronRight className="ml-2 h-5 w-5" />
                    </>
                  )}
                </Button>
              </div>
            )}
          </div>

          {/* Navigation Controls */}
          <div className="mt-8 flex items-center justify-between border-t border-slate-100 pt-6 dark:border-slate-800">
            <Button
              variant="outline"
              onClick={handleBack}
              disabled={
                isProcessing ||
                !engineState ||
                (engineState.answeredQuestions?.length || 0) === 0
              }
              className="h-10 rounded-xl px-4"
            >
              Previous Question
            </Button>

            <Button
              variant="ghost"
              onClick={handleSkip}
              disabled={isProcessing || currentQuestion?.mandatory}
              className={`text-muted-foreground hover:text-foreground h-10 rounded-xl px-4 ${
                currentQuestion?.mandatory ? 'opacity-30 cursor-not-allowed' : ''
              }`}
            >
              <SkipForward className="mr-2 h-4 w-4" />
              Skip
            </Button>

            <p className="text-muted-foreground text-[10px] font-bold tracking-widest uppercase">
              Secure Assessment System
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Observation Summary */}
      {engineState?.redFlags?.length > 0 && (
        <Card className="border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/20">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-slate-400" />
              <div>
                <p className="font-medium text-slate-700 dark:text-slate-300">
                  Observations recorded for review
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  Your notes and responses have been flagged for clinical review by the
                  clinician.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
