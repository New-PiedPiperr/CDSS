'use client';

import { useState } from 'react';
import useAssessmentStore from '@/store/assessmentStore';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  Loader2,
  ClipboardList,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Send,
  User,
  ArrowLeft,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getAssessmentSummary,
  completeAssessment,
  prepareForAiAnalysis,
  isEngineForRegion,
  replayToQuestion,
} from '@/lib/branching-assessment-engine';
import { BODY_REGIONS } from '@/constants/medicalRules';

/**
 * ASSESSMENT SUMMARY COMPONENT
 * =============================
 * Displays a full summary of all answered questions before AI analysis.
 *
 * TASK 4 IMPLEMENTATION:
 * - Shows all questions answered
 * - Displays patient responses
 * - Allows patient to review
 * - Requires confirmation before submission
 * - No diagnosis shown before patient confirmation
 *
 * TRACEABILITY:
 * This component generates the assessment trace that will be stored
 * for clinician review.
 */
export default function AssessmentSummary({ onSubmit, onEdit }) {
  const { selectedRegion, engineState, biodata, setStep, setAssessmentTrace, updateEngineState, setEditPrefill } =
    useAssessmentStore();

  const [isExpanded, setIsExpanded] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Get summary from engine state
  const summary = engineState ? getAssessmentSummary(engineState) : null;

  /**
   * HANDLE SUBMIT FOR ANALYSIS
   * ===========================
   * Prepares the assessment data and sends for AI temporal diagnosis.
   * Creates an assessment trace for clinician review.
   */
  const handleSubmitForAnalysis = async () => {
    if (!engineState || !biodata) {
      toast.error('Missing assessment data. Please restart the assessment.');
      return;
    }
    if (!summary?.canSubmit) {
      toast.error('Please answer the required questions before submitting.');
      return;
    }
    if (selectedRegion && !isEngineForRegion(engineState, selectedRegion)) {
      toast.error('Region mismatch. Please restart the assessment for this region.');
      return;
    }

    setIsSubmitting(true);

    try {
      // Complete the engine state and prepare for AI analysis
      const completedState = completeAssessment(engineState);
      const aiPayload = prepareForAiAnalysis(completedState, biodata);

      /**
       * ASSESSMENT TRACE
       * =================
       * Store the full trace for clinician review.
       * This includes:
       * - All questions and answers
       * - Condition likelihood analysis
       * - Red flags detected
       * - Rule-out decisions
       * - Timestamps for audit
       */
      const assessmentTrace = {
        region: selectedRegion,
        biodata,
        questionsAnswered: completedState.answeredQuestions || [],
        conditionAnalysis: completedState.summary.rankedConditions,
        redFlags: completedState.redFlags,
        primarySuspicion: completedState.summary.primarySuspicion,
        differentialDiagnoses: completedState.summary.differentialDiagnoses,
        startedAt: completedState.startedAt,
        completedAt: completedState.completedAt,
        totalQuestions: (completedState.answeredQuestions || []).length,
      };

      setAssessmentTrace(assessmentTrace);

      // Call the parent onSubmit with prepared data
      if (onSubmit) {
        await onSubmit(aiPayload);
      }
    } catch (error) {
      console.error('Error preparing submission:', error);
      toast.error('Error preparing your assessment. Please try again.');
      setIsSubmitting(false);
    }
  };

  if (!summary) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <Loader2 className="text-primary mx-auto h-10 w-10 animate-spin" />
          <p className="text-muted-foreground mt-4">Loading summary...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Header */}
      <div className="text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Assessment Progress
        </h1>
        <p className="text-muted-foreground mt-2">
          You&apos;ve completed the required questions. Your responses have been recorded
          for review.
        </p>
      </div>

      {/* Biodata Summary */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-4">
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 rounded-full p-2">
              <User className="text-primary h-5 w-5" />
            </div>
            <div>
              <p className="font-medium">{biodata?.fullName}</p>
              <p className="text-muted-foreground text-sm">
                {biodata?.sex} •{' '}
                {biodata?.age != null ? `${biodata.age} yrs` : 'N/A'} •{' '}
                {biodata?.occupation}
                {biodata?.height != null && ` • ${biodata.height} m`}
                {biodata?.weight != null && ` • ${biodata.weight} kg`}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Region Info */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="bg-primary/10 rounded-full p-2">
                <ClipboardList className="text-primary h-5 w-5" />
              </div>
              <div>
                <p className="font-medium">Assessment Region</p>
                <p className="text-primary text-sm font-semibold uppercase">
                  {BODY_REGIONS.find((r) => r.id === selectedRegion)?.name || summary.title || selectedRegion}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold">{summary.answeredCount}</p>
              <p className="text-muted-foreground text-xs">Questions Answered</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {summary.unknownQuestions?.length > 0 && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="p-4">
            <p className="font-bold">Unanswered questions</p>
            <p className="text-muted-foreground mt-1 text-sm">
              {summary.unknownQuestions.length} optional question(s) were left unanswered. They are not counted as answered.
            </p>
          </CardContent>
        </Card>
      )}

      {summary.confidenceNote && (
        <Card className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="p-4">
            <p className="font-bold">Checks still to be done in person</p>
            <p className="text-muted-foreground mt-1 text-sm">{summary.confidenceNote}</p>
            <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
              {[...new Set(summary.skippedClinicianTests.map((t) => t.patientLabel))].map(
                (label) => (
                  <li key={label} className="flex gap-2">
                    <span className="text-slate-300">•</span>
                    <span className="first-letter:uppercase">{label}</span>
                  </li>
                )
              )}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Questions & Answers List */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-0">
          {/* Collapsible Header */}
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="flex w-full items-center justify-between p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
          >
            <span className="font-medium">View All Answers</span>
            {isExpanded ? (
              <ChevronUp className="h-5 w-5" />
            ) : (
              <ChevronDown className="h-5 w-5" />
            )}
          </button>

          {/* Questions List */}
          {isExpanded && (
            <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {summary.questionsAnswered.map((qa, index) => (
                <div key={index} className="p-4">
                  <p className="text-muted-foreground text-sm">
                    {qa.question}
                  </p>
                  <div className="mt-1 flex items-center justify-between gap-3">
                    <p className="font-medium">
                      <CheckCircle2 className="mr-2 inline h-4 w-4 text-green-500" />
                      {qa.answer}
                    </p>
                    {qa.questionId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const rebuilt = replayToQuestion(engineState, qa.questionId);
                          updateEngineState(rebuilt);
                          setEditPrefill(rebuilt.editPrefill);
                          setStep('questions');
                        }}
                      >
                        Edit
                      </Button>
                    )}
                  </div>
                  {/* Removed category tags per user request */}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          variant="outline"
          size="lg"
          onClick={() => setStep('questions')}
          disabled={isSubmitting}
          className="border-slate-200 font-bold dark:border-slate-800"
        >
          <ArrowLeft className="mr-2 h-5 w-5" />
          Back to Questions
        </Button>
        <Button
          size="lg"
          onClick={handleSubmitForAnalysis}
          disabled={isSubmitting || !summary.canSubmit}
          className="bg-primary hover:bg-primary/90 flex-1 font-bold"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Submitting...
            </>
          ) : (
            <>
              <Send className="mr-2 h-5 w-5" />
              Submit for Review
            </>
          )}
        </Button>
      </div>

      {/* Disclaimer */}
      <p className="text-muted-foreground text-center text-xs">
        By submitting, you confirm that the information provided is accurate to the best
        of your knowledge. Your assessment will be reviewed by a qualified clinician.
      </p>
    </div>
  );
}
